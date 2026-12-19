//! Running a node: its request handler, its listener and its peer container started as one
//! future, and the remote that drives it handed back.

use super::*;

impl<R: Ratchet, T: PlatformOps> CitadelNode<R, T> {
    /// Note: spawning via handle is more efficient than joining futures. Source: https://cafbit.com/post/tokio_internals/
    /// To handle the shutdown process, we need
    /// This will panic if called twice in succession without a proper server reload.
    /// Returns a handle to communicate with the [CitadelNode].
    #[allow(clippy::type_complexity)]
    #[allow(unused_results, unused_must_use)]
    pub(crate) fn load(
        this: CitadelNode<R, T>,
        account_manager: AccountManager<R, R>,
        shutdown: citadel_io::tokio::sync::oneshot::Sender<()>,
        localset_opt: Option<LocalSet>,
    ) -> (
        NodeRemote<R>,
        Pin<Box<dyn RuntimeFuture>>,
        Option<LocalSet>,
        KernelAsyncCallbackHandler<R>,
    ) {
        // Allow the listeners to read data without instantly returning
        // Load the readers
        let read = inner!(this);

        let sess_mgr = read.session_manager.clone();
        let kernel_tx = read.to_kernel.clone();
        let node_type = read.local_node_type;

        let (outbound_send_request_tx, outbound_send_request_rx) =
            BoundedSender::new(MAX_OUTGOING_UNPROCESSED_REQUESTS); // for the Hdp remote
        let kernel_async_callback_handler = KernelAsyncCallbackHandler {
            inner: Arc::new(Mutex::new(KernelAsyncCallbackHandlerInner {
                map: HashMap::new(),
            })),
        };
        let remote = NodeRemote::new(
            outbound_send_request_tx,
            kernel_async_callback_handler.clone(),
            account_manager,
            node_type,
            read.session_manager.local_rebinder(),
            read.session_manager.traffic(),
            read.session_manager.footprint_source(),
        );
        let tt = read
            .session_manager
            .load_server_remote_get_tt(remote.clone());
        let session_manager = read.session_manager.clone();
        let server_only_session_settings = read
            .server_only_session_init_settings
            .clone()
            .unwrap_or_default();

        drop(read);

        let outbound_kernel_request_handler = Self::outbound_kernel_request_handler(
            this.clone(),
            kernel_tx.clone(),
            outbound_send_request_rx,
        );
        let primary_stream_listener = if node_type.is_server() {
            Some(Self::listen_primary(
                this.clone(),
                tt,
                kernel_tx.clone(),
                server_only_session_settings,
            ))
        } else {
            None
        };
        let peer_container = CitadelSessionManager::run_peer_container(session_manager);

        let server_future = async move {
            // The group registry must be back before the first client connects: a connect is
            // what prompts an owner or member to restore its groups.
            if node_type.is_server() {
                sess_mgr.restore_message_groups().await?;
            }
            let res = if let Some(primary_stream_listener) = primary_stream_listener {
                citadel_io::tokio::select! {
                    res0 = outbound_kernel_request_handler => {
                        log::trace!(target: "citadel", "OUTBOUND KERNEL REQUEST HANDLER ENDED: {:?}", res0);
                        res0
                    }

                    res1 = primary_stream_listener => res1,
                    res2 = peer_container => res2,
                }
            } else {
                citadel_io::tokio::select! {
                    res0 = outbound_kernel_request_handler => {
                        log::trace!(target: "citadel", "OUTBOUND KERNEL REQUEST HANDLER ENDED: {:?}", res0);
                        res0
                    }

                    res1 = peer_container => res1,
                }
            };

            // The sessions stop, and drain what they accepted (`link::drain`), before the kernel
            // is told: a message one could not send is reported while the kernel still reads.
            sess_mgr.stop_and_drain().await;

            if kernel_tx.unbounded_send(NodeResult::Shutdown).is_err() {
                log::warn!(target: "citadel", "Unable to send shutdown result to kernel (kernel died prematurely?)");
            }

            // the kernel will wait until the server shuts down to prevent cleanup tasks from being killed too early
            shutdown.send(());

            citadel_io::time::timeout(Duration::from_millis(1000), sess_mgr.shutdown())
                .await
                .map_err(|err| NetworkError::generic(err.to_string()))?;

            log::trace!(target: "citadel", "HdpServer shutting down (future ended)...");

            res
        };

        //handle.load_server_future(server_future);
        (
            remote,
            Box::pin(server_future),
            localset_opt,
            kernel_async_callback_handler,
        )
    }
}
