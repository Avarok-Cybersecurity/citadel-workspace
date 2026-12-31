# Contract: apps ABI minor 4 — `ui.text`, `files.opened` and widgets

Additive over minor 3: an app built for an earlier minor runs unchanged. The types and their bounds
are `citadel-internal-service/citadel-app-sdk-types/src/calls/{text,files}.rs`; this page says what
they are for and what each side may rely on.

## 1. Numbers

| What | Value |
|---|---|
| ABI minor | `ABI_MINOR_TEXT = 4` = `ABI_MINOR` |
| Group 22 `text` | 1 `TextShow`, 2 `TextRead`, 3 `TextMark`, 4 `TextHide` |
| Group `files` | op 5 `OpenedFileSave` |
| Events | `AppEvent::Text(TextEvent)`, `AppEvent::OpenedFileChanged`, and `OpenFile::saves` |

## 2. Capabilities

| Name | Gives | Installer needs |
|---|---|---|
| `ui.text` | the page draws a field of plain text the app gives it | `AppInstall` |
| `files.opened` | a file the member opened in the app can be saved back to where it is, and only that file | `AppInstall` |

An app with `files.opened` sees no folder, no path and no other file. It is handed one file's name,
bytes and version, for as long as the instance runs.

## 3. The field

An app has no timers, no caret and no input method, so a field is the page's: selection, undo,
redo, finding, wrapping, dictation and what a screen reader hears are the browser's own. The app
gives a text (`TextShow`), is told when to save (`TextEvent::Changed`), reads it (`TextRead`) and says
what became of it (`TextMark`). The page guarantees:

- **"Saved" is said only of the text that is there now.** A `Saved` for an older revision goes on
  reading as saving.
- **Nothing typed is lost with the page.** What is not saved is kept on this device within 250 ms,
  sealed under a key that does not leave the browser, and handed back as `TextShown::draft` the next
  time the same `keep.name` is shown. It is forgotten when it is saved and when the account signs out.
- **Nothing is cut.** A text over `max_bytes` stays in the field, and the person is told by how much
  it is too long.
- **Text is text.** Nothing in it is a link or markup.

## 4. Saving an opened file

`OpenedFileSave` writes over the version `base` and no other. When the file has changed since (another
window, another device), nothing is written and the reply is what it holds now
(`OpenedFileSaved::Changed`); the app asks the person. A file keeps its identity through a rename or a
move.

## 5. A product as a widget

`creates[].widget: true` in the manifest says that a product of the app can stand on a desktop as a
card in place of its icon. The desktop then offers "Show as a widget" for files with the product's
extension. In a card the app is the same app on the same file: it draws and saves as in a window.
