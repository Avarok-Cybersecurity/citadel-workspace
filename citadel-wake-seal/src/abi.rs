//! The module's raw exports. No imports: the host passes bytes in through `wake_alloc`ed buffers
//! and reads results back from them. Every function returns the bytes written (>= 0) or a
//! negative code: -1 a bad public key, -2 a bad secret key, -3 not sealed, -4 rejected,
//! -5 an output buffer too small. The notice check's codes are notice_abi.rs's.
//!
//! Hosts: citadel-workspaces/public/wake-seal/wake-seal.js (one loader for the service worker,
//! the page's tests and the tenant object).

use crate::{
    OpenError, SealError, KEYGEN_RANDOM_LEN, OVERHEAD, PUBLIC_KEY_LEN, SEAL_RANDOM_LEN,
    SECRET_KEY_LEN,
};
use std::slice;

const BAD_PUBLIC_KEY: i32 = -1;
const BAD_SECRET_KEY: i32 = -2;
const NOT_SEALED: i32 = -3;
const REJECTED: i32 = -4;
const TOO_SMALL: i32 = -5;

/// # Safety
/// The host reads and writes only within the buffers it was given, by their lengths.
pub(crate) unsafe fn bytes<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if len == 0 {
        &[]
    } else {
        slice::from_raw_parts(ptr, len)
    }
}

pub(crate) unsafe fn write(out: *mut u8, cap: usize, value: &[u8]) -> i32 {
    if value.len() > cap {
        return TOO_SMALL;
    }
    slice::from_raw_parts_mut(out, value.len()).copy_from_slice(value);
    value.len() as i32
}

fn array<const N: usize>(value: &[u8]) -> Option<[u8; N]> {
    value.try_into().ok()
}

#[no_mangle]
pub extern "C" fn wake_alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len);
    let ptr = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    ptr
}

/// # Safety
/// `ptr` and `len` are exactly what `wake_alloc(len)` returned and was given.
#[no_mangle]
pub unsafe extern "C" fn wake_free(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len));
}

#[no_mangle]
pub extern "C" fn wake_sizes(which: u32) -> i32 {
    (match which {
        0 => PUBLIC_KEY_LEN,
        1 => SECRET_KEY_LEN,
        2 => OVERHEAD,
        3 => KEYGEN_RANDOM_LEN,
        4 => SEAL_RANDOM_LEN,
        _ => return -1,
    }) as i32
}

/// Writes the public key to `pk_out` and the secret key to `sk_out`; returns the public key's length.
///
/// # Safety
/// As `bytes`/`write`: `random` holds 64 bytes, `pk_out` and `sk_out` their keys' lengths.
#[no_mangle]
pub unsafe extern "C" fn wake_keypair(
    random: *const u8,
    random_len: usize,
    pk_out: *mut u8,
    pk_cap: usize,
    sk_out: *mut u8,
    sk_cap: usize,
) -> i32 {
    let Some(randomness) = array::<KEYGEN_RANDOM_LEN>(bytes(random, random_len)) else {
        return TOO_SMALL;
    };
    let (public, secret) = crate::keypair(randomness);
    let written = write(sk_out, sk_cap, &secret);
    if written < 0 {
        return written;
    }
    write(pk_out, pk_cap, &public)
}

/// # Safety
/// As `bytes`.
#[no_mangle]
pub unsafe extern "C" fn wake_check_public_key(pk: *const u8, pk_len: usize) -> i32 {
    match crate::check_public_key(bytes(pk, pk_len)) {
        Ok(()) => 0,
        Err(SealError::BadPublicKey) => BAD_PUBLIC_KEY,
    }
}

/// # Safety
/// As `bytes`/`write`.
#[no_mangle]
pub unsafe extern "C" fn wake_seal(
    pk: *const u8,
    pk_len: usize,
    notice: *const u8,
    notice_len: usize,
    random: *const u8,
    random_len: usize,
    out: *mut u8,
    cap: usize,
) -> i32 {
    let Some(randomness) = array::<SEAL_RANDOM_LEN>(bytes(random, random_len)) else {
        return TOO_SMALL;
    };
    match crate::seal(bytes(pk, pk_len), bytes(notice, notice_len), randomness) {
        Ok(sealed) => write(out, cap, &sealed),
        Err(SealError::BadPublicKey) => BAD_PUBLIC_KEY,
    }
}

/// # Safety
/// As `bytes`/`write`.
#[no_mangle]
pub unsafe extern "C" fn wake_open(
    sk: *const u8,
    sk_len: usize,
    sealed: *const u8,
    sealed_len: usize,
    out: *mut u8,
    cap: usize,
) -> i32 {
    match crate::open(bytes(sk, sk_len), bytes(sealed, sealed_len)) {
        Ok(notice) => write(out, cap, &notice),
        Err(OpenError::BadSecretKey) => BAD_SECRET_KEY,
        Err(OpenError::NotSealed) => NOT_SEALED,
        Err(OpenError::Rejected) => REJECTED,
    }
}
