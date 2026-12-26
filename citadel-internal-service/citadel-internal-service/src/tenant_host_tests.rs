use super::{TenantHostSuffix, TENANT_HOST_SUFFIX_ENV, TENANT_HOST_SUFFIX_FLAG};

const PRODUCTION: &str = ".work.avarok.net";
const STAGING: &str = ".staging.avarok.net";

#[test]
fn the_suffix_is_required_and_the_refusal_names_the_flag_and_the_env_var() {
    for (env, cli) in [
        (None, None),
        (Some(""), None),
        (None, Some("")),
        (Some(""), Some("")),
    ] {
        let message = TenantHostSuffix::resolve(env, cli).unwrap_err();
        assert!(message.contains(TENANT_HOST_SUFFIX_FLAG), "{message}");
        assert!(message.contains(TENANT_HOST_SUFFIX_ENV), "{message}");
    }
}

#[test]
fn the_env_var_wins_over_the_flag_and_an_empty_one_is_unset() {
    let env = TenantHostSuffix::resolve(Some(STAGING), Some(PRODUCTION)).unwrap();
    assert_eq!(env.as_str(), STAGING);
    let cli = TenantHostSuffix::resolve(Some(""), Some(PRODUCTION)).unwrap();
    assert_eq!(cli.as_str(), PRODUCTION);
}

#[test]
fn a_well_formed_suffix_is_kept_as_given_after_trimming() {
    assert_eq!(
        TenantHostSuffix::parse(" .work.avarok.net ")
            .unwrap()
            .as_str(),
        PRODUCTION
    );
    assert_eq!(
        TenantHostSuffix::parse(".a-1.example").unwrap().as_str(),
        ".a-1.example"
    );
}

#[test]
fn a_malformed_suffix_is_refused() {
    for bad in [
        "work.avarok.net",
        ".",
        ".net",
        ".Work.avarok.net",
        ".work.avarok.net:443",
        ".work.avarok.net/",
        ".work..avarok.net",
        "..work.avarok.net",
        ".work.avarok.net.",
        ".-work.avarok.net",
        ".work-.avarok.net",
        ".wo rk.avarok.net",
        "https://work.avarok.net",
    ] {
        let message = TenantHostSuffix::parse(bad).unwrap_err();
        assert!(!message.is_empty(), "{bad:?}");
        assert!(TenantHostSuffix::resolve(None, Some(bad))
            .unwrap_err()
            .contains(TENANT_HOST_SUFFIX_FLAG));
    }
    let long = format!(".{}.net", "a".repeat(64));
    assert!(TenantHostSuffix::parse(&long).is_err());
}

#[test]
fn a_tenant_host_is_one_label_under_the_configured_suffix_and_no_other() {
    let production = TenantHostSuffix::parse(PRODUCTION).unwrap();
    let staging = TenantHostSuffix::parse(STAGING).unwrap();
    assert_eq!(
        staging.tenant_label("acme.staging.avarok.net"),
        Some("acme")
    );
    assert_eq!(production.tenant_label("acme.staging.avarok.net"), None);
    assert_eq!(
        production.tenant_label("acme.work.avarok.net"),
        Some("acme")
    );
    assert_eq!(staging.tenant_label("acme.work.avarok.net"), None);
    for not_tenant in [
        "staging.avarok.net",
        "a.b.staging.avarok.net",
        "-a.staging.avarok.net",
    ] {
        assert_eq!(staging.tenant_label(not_tenant), None, "{not_tenant:?}");
    }
}
