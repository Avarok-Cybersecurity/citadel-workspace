use super::super::account::tests::Records;
use super::*;

#[tokio::test]
async fn a_second_one_set_aside_leaves_the_first_and_none_is_kept_twice() {
    let records = Records::default();
    for sealed in [vec![1], vec![2], vec![1]] {
        add(&records, 7, sealed).await.unwrap();
    }
    assert_eq!(all(&records, 7).await.unwrap(), [vec![1], vec![2]]);
    assert!(all(&records, 8).await.unwrap().is_empty());
}
