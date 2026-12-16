#[cfg(test)]
#[cfg(feature = "jwt-testing")]
mod tests {
    use citadel_crypt::ratchets::stacked::ratchet::constructor::{
        BobToAliceTransferType, StackedRatchetConstructor,
    };
    use citadel_crypt::ratchets::stacked::ratchet::StackedRatchet;
    use citadel_pqcrypto::constructor_opts::ConstructorOpts;
    use std::collections::HashMap;

    #[citadel_io::tokio::test]
    #[ignore = "reaches a live Firebase project: set CITADEL_TEST_FIREBASE_API_KEY and CITADEL_TEST_GOOGLE_SERVICES_FILE, then run with --ignored"]
    async fn jwt() {
        citadel_logging::setup_log();
        const USER: u64 = 999;
        let api_key = std::env::var("CITADEL_TEST_FIREBASE_API_KEY")
            .expect("CITADEL_TEST_FIREBASE_API_KEY must name the Firebase web API key");
        let services_file = std::env::var("CITADEL_TEST_GOOGLE_SERVICES_FILE")
            .expect("CITADEL_TEST_GOOGLE_SERVICES_FILE must name a Google services JSON file");
        let auth =
            citadel_user::external_services::google_auth::GoogleAuth::load_from_google_services_file(
                &services_file,
            )
                .await
                .unwrap();
        let jwt = auth.sign_new_custom_jwt_auth(USER).unwrap();
        log::trace!(target: "citadel", "JWT: {}", jwt);

        let mut firebase_rtdb = firebase_rtdb::FirebaseRTDB::new_from_jwt(
            "https://verisend-d3aec-default-rtdb.firebaseio.com/",
            jwt,
            &api_key,
        )
        .await
        .unwrap();
        let mut map = HashMap::new();
        map.insert("cid", "777");
        map.insert("name", "A peer");

        let resp = firebase_rtdb
            .root()
            .await
            .unwrap()
            .child("users")
            .child(USER.to_string())
            .child("peers")
            .final_node("777")
            .post(&map)
            .await
            .unwrap();
        log::trace!(target: "citadel", "RESP: {}", resp);

        firebase_rtdb.renew_token().await.unwrap();

        let resp = firebase_rtdb
            .root()
            .await
            .unwrap()
            .child("users")
            .child(USER.to_string())
            .child("peers")
            .child("second")
            .final_node("777")
            .post(&map)
            .await
            .unwrap();
        log::trace!(target: "citadel", "RESP: {}", resp);
    }
}
