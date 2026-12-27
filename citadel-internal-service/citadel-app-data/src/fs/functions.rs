//! `std::fs`'s free functions, on one default filesystem: the real disk in a native program
//! (here), the app's private folder in an app (the guest SDK).

/// Defines `read`, `write`, ... and the `File` and `OpenOptions` of `$fs`, a `Default` backend.
#[macro_export]
macro_rules! free_functions {
    ($fs:ty) => {
        /// The filesystem the free functions of this module use.
        pub type DefaultFs = $fs;

        $crate::free_functions!(@fns $fs,
            read(path) -> Vec<u8>;
            read_to_string(path) -> String;
            create_dir(path) -> ();
            create_dir_all(path) -> ();
            read_dir(path) -> $crate::fs::ReadDir;
            metadata(path) -> $crate::fs::Metadata;
            exists(path) -> bool;
            remove_file(path) -> ();
            remove_dir(path) -> ();
            remove_dir_all(path) -> ();
            open(path) -> $crate::fs::File<$fs>;
            create(path) -> $crate::fs::File<$fs>;
        );

        /// See [`Filesystem::write`]($crate::fs::Filesystem::write).
        pub async fn write<P, C>(path: P, contents: C) -> std::io::Result<()>
        where
            P: AsRef<std::path::Path> + $crate::MaybeSend,
            C: AsRef<[u8]> + $crate::MaybeSend + $crate::MaybeSync,
        {
            $crate::fs::Filesystem::write(&<$fs>::default(), path, contents).await
        }

        /// See [`Filesystem::rename`]($crate::fs::Filesystem::rename).
        pub async fn rename<P, Q>(from: P, to: Q) -> std::io::Result<()>
        where
            P: AsRef<std::path::Path> + $crate::MaybeSend,
            Q: AsRef<std::path::Path> + $crate::MaybeSend,
        {
            $crate::fs::Filesystem::rename(&<$fs>::default(), from, to).await
        }

        /// See [`Filesystem::copy`]($crate::fs::Filesystem::copy).
        pub async fn copy<P, Q>(from: P, to: Q) -> std::io::Result<u64>
        where
            P: AsRef<std::path::Path> + $crate::MaybeSend,
            Q: AsRef<std::path::Path> + $crate::MaybeSend,
        {
            $crate::fs::Filesystem::copy(&<$fs>::default(), from, to).await
        }
    };
    (@fns $fs:ty, $($name:ident(path) -> $out:ty;)*) => {$(
        #[doc = concat!("See [`Filesystem::", stringify!($name), "`]($crate::fs::Filesystem::", stringify!($name), ").")]
        pub async fn $name<P: AsRef<std::path::Path> + $crate::MaybeSend>(path: P) -> std::io::Result<$out> {
            $crate::fs::Filesystem::$name(&<$fs>::default(), path).await
        }
    )*};
}
