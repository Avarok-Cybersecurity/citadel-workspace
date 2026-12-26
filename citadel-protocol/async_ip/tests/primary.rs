#[cfg(test)]
mod tests {
    use async_ip::{get_all, get_all_multi_concurrent};
    use citadel_io::tokio;

    /// The lookups are plain HTTP, so any provider will do; reqwest needs one installed.
    fn provider() {
        let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    }

    #[tokio::test]
    async fn get() {
        provider();
        let addrs = get_all(None).await.unwrap();
        println!("Addrs: {addrs:?}");
    }

    #[tokio::test]
    async fn get_multi() {
        provider();
        let addrs = get_all_multi_concurrent(None).await.unwrap();
        println!("Addrs: {addrs:?}");
    }
}
