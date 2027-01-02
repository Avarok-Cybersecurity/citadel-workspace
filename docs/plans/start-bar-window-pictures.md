# Small pictures of windows in the Shelf start bar

Shelf shows each open window as a small picture of itself. This note says what a page can
photograph of its own windows, what it cannot, and the rules the pictures follow. It was written
before the code, from an experiment run in Chromium and WebKit.

## What is possible

A window of the desktop is one of three things.

| What the window shows | Can the page picture it? | How |
|---|---|---|
| Our own DOM (Notepad, Files, the launcher, a window's frame) | Yes | The window's subtree is copied, put into an SVG `foreignObject` with the page's own style rules, loaded as an image and drawn small onto a canvas. Rules, custom properties, pseudo-elements and what was typed all came through in both engines; 9 ms in Chromium and 36 ms in WebKit for a small window. |
| A canvas in our own document (the document engine, a whiteboard) | Yes, when the canvas is readable | Its pixels are copied into the picture. A canvas the browser will not let us read is left out. |
| An app in a sandboxed frame | No | The page cannot see into the frame, by design, and a copy of the frame would start the app a second time. |

The browser offers nothing better. Screen capture asks the person each time and records the
whole screen. There is no way to ask the browser for a picture of an element.

## Rules

1. **Never a faked picture.** A window the page cannot picture (an app in a frame, an unreadable
   canvas, a window that was never shown) stands as its app's icon on a plain card. A window that
   mixes our DOM with a frame is also a card: a picture with a hole in it would misstate the window.
2. **In this page's memory only.** A picture is a small bitmap held by the page. It is never
   written to storage, never sent, and goes when its window closes or the desktop is left.
3. **Taken rarely.** A picture is taken when a window is left (another comes in front, or it is
   minimised), and once for a window that has none when the desktop has rested a moment: the one
   in front first, then the others, one after another, each tried once. Never on a timer that
   repeats, never while typing. A window that is put away and not drawn is not pictured then; it
   keeps the picture taken when it was left.
4. **Bounded.** One picture per window, at most 192 by 108 pixels (about 83 KB each), and at most
   24 of them: the least recently taken goes first. A window with more than 3000 elements is not
   copied and stands as a card. The copy and its text are dropped as soon as the bitmap is drawn.
5. **While someone else sees this desktop.** No picture is shown and none is taken: every window
   stands as its card, and the pictures held are dropped the moment it begins. This holds for
   every way the desktop is shown to somebody else: this page sharing the screen in a call,
   lending the view or the keyboard of the desktop, and a recording that runs. Today the page
   can do only the first; the other two are named in that one place, so whoever builds them
   reports there and the pictures follow with no change of their own. A desktop's sharing mode
   ("read" or "collaborate") lets others see which apps are open on it, not what is on this
   screen, and is not counted. One place answers
   the question "is someone else seeing this desktop?", and the pictures ask only it. A picture
   is by its nature older than its window, and it shows windows that are minimised or covered, so
   it could put in front of a viewer what the window itself is not showing. Pictures return,
   taken afresh, when nobody else is looking.
6. **What we cannot know.** Another program that shares or records the screen (a meeting app, the
   system's recorder, a capture card) does so without telling the page. A page is not told, so
   rule 5 cannot cover it, and the text beside the setting says so in these words.

A test holds rule 2: with pictures taken, nothing of them reaches storage, a message to another
tab, or the agent.

## What a picture leaves out

Pictures loaded from outside the document (a photo shown from an address) are not carried into
the copy unless the browser lets the page read them; web fonts fall back to the system's. At the
size of a picture neither changes what a person recognises the window by. A list or page that
was scrolled is pictured from its top: the copy does not carry where it was scrolled to. Text
typed into a field is carried, a password never.
