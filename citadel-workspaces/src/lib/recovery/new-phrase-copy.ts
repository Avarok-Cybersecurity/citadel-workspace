/** What is said before a new recovery phrase, where new-phrase-risk.ts says to ask first. */
export const NEW_PHRASE_RISK_COPY = {
  title: 'Before you make a new phrase',
  warning: 'If you make a new phrase, some files may not open on your other devices. Keep your current phrase written down.',
  blocked:
    "For now, you can't make a new phrase on an account with more than one device, unless someone else may " +
    'have your current one.',
  neverWritten:
    'If you never wrote your phrase down, your account still works on the devices you have. Keep those devices ' +
    'and your password: if you lose them all, nothing can bring your account back without the phrase.',
  stolen: 'Someone else may have my phrase',
  question: 'Do you have your current phrase?',
  kept: "I've kept my current phrase written down.",
  notKept: "I don't have my current phrase.",
  notKeptDetail:
    "Then keep your other devices as they are, and don't reset them or remove any that isn't lost or stolen. Only " +
    "go on if someone else may have your phrase, or if this is the only device you've ever used.",
  make: 'Make a new phrase',
  cancel: 'Not now',
} as const;
