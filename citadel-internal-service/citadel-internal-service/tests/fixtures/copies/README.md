# Recorded copies

What an agent gives a browser of its accounts (`ExportAccountRecords`), recorded from a real
agent of the version in the file's name. The tests in
`src/kernel/handover/standby_recorded_copy_tests.rs` take each one in, so that a browser accepts
every kind of record that version sends.

**The keys in these files are real keys of throwaway accounts.** The accounts were made for the
recording, on a server of its own on one computer, and that server and its data are gone. The
keys open nothing. A secret scanner may point at them.

`from-0.15.39.json`: one account that is signed in, has a contact, has exchanged a message with
it, and keeps one file at the server. The test names the kinds of record it has none of.

Each record's bytes are base64; everything else is as the agent sends it.
