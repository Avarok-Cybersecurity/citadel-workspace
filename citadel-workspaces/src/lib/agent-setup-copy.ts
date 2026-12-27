import { LINUX_APPIMAGE_ASSET, RELEASE_REPO, type AgentPlatform } from '@/lib/agent-download';

/**
 * Every word the app uses to tell a visitor how to get, install or start the agent.
 *
 * One module, because the instructions drifted whenever they had more than one home: the
 * Mac got an app while the connection dialog and the create-workspace flow kept describing
 * archives, and each copy was right about a different release. `AgentSetup` is the only
 * component that renders these, and `agent-setup-copy-has-one-home.test.ts` fails if any
 * step below is written out in a second source file.
 */
const DOWNLOAD_THE_AGENT: string = 'Download the agent';

export const AGENT_SETUP_COPY = {
  question: "Don't have the agent running?",
  intro: 'Citadel needs a small program on this machine to hold your connections.',
  /** When the browser, not the agent, is what stands between this page and the agent. */
  loopback: {
    deniedHeading: 'Your browser is blocking Citadel from reaching the agent',
    deniedBody:
      'Chrome asks before a website may connect to apps on this device, and it was told no. To allow it, open the site settings from the icon at the left of the address bar, set local network access (apps on this device) to Allow, and reload.',
    promptHeading: 'Your browser will ask first',
    promptBody:
      'Chrome asks before a website may connect to apps on this device. When it asks, choose Allow: the Citadel agent is the app on this device it connects to.',
  },
  downloadHeading: DOWNLOAD_THE_AGENT,
  /** The chip beside the connection indicator while this tab runs the agent itself. */
  inPageChip: {
    label: DOWNLOAD_THE_AGENT,
    whyLabel: 'Why download the agent',
    why: 'Citadel is running inside this tab. A browser may put a background tab to sleep; the installed agent stays awake and keeps messages arriving.',
    dismissLabel: 'Hide the download suggestion',
  },
  /**
   * The same suggestion on a phone, in the navigation drawer. There is no agent for phones, so
   * it is the desktop app, for later on a computer; the link goes to the page that says so.
   */
  phoneChip: {
    label: 'Get Citadel for your computer',
    whyLabel: 'About Citadel for computers',
    why: 'There is no Citadel app to download for phones: here Citadel runs inside this browser, which may pause it in the background. On a Mac, Windows or Linux computer, the desktop app stays awake and keeps messages arriving.',
    dismissLabel: 'Hide the download suggestion',
  },
  /** The agent page opened on a phone: what to do there, since nothing installs on it. */
  phonePage: {
    heading: 'Citadel for your computer',
    body: 'Phones run Citadel in the browser, so there is nothing to install here. To get the desktop app, open this page on a Mac, Windows or Linux computer:',
    copyLink: 'Copy the link',
    copied: 'Link copied',
  },
  /**
   * A desktop agent is known on this computer and is not running, so the page runs Citadel itself
   * (mobile-onboarding/agent-presence.ts). It hands back to the agent when it starts again.
   */
  inBrowser: {
    notice: 'Your Citadel agent isn’t running. You’re using Citadel in this browser.',
    link: 'Start or install the agent',
    /** An agent runs here and turned this page away (mobile-onboarding/agent-refusal.ts). */
    refused: 'The Citadel Agent on this computer didn’t accept this browser. Another user of this computer may have started it. You’re using Citadel in this browser.',
    dismissLabel: 'Hide this notice',
  },
  /** When another tab's in-page agent holds this browser's store, so this tab follows that one. */
  anotherTab: {
    notice: 'Citadel is running in another tab of this browser. This tab works through that one.',
    dismissLabel: 'Hide this notice',
  },
  /**
   * A Citadel Agent is known on this computer and this page could not reach it (installed-agent-
   * evidence.ts). One action: the menu-bar app opens the site with a fresh link to the agent.
   */
  /** A browser without post-quantum key exchange, which the installed agent requires (connection-states/browser-kex.ts). */
  browserTooOld: {
    title: 'Update your browser',
    sentence: 'This browser cannot make the post-quantum connection Citadel Agent requires. Update it, then reload.',
    reload: 'Reload page',
    details: 'The connection to this site agreed a classical key exchange (no ML-KEM).',
  },
  recoverAgent: {
    title: 'Open Citadel from the menu bar',
    sentence: 'Click the Citadel icon in your menu bar or system tray, then choose Open Citadel Workspaces.',
    tryAgain: 'Try again',
    trying: 'Trying…',
    useBrowser: 'Use this browser instead',
    useBrowserWhy: 'Citadel then runs inside this tab and takes your accounts over from the agent.',
    /** Where an agent runs here and turned this page away (mobile-onboarding/agent-refusal.ts). */
    quitTheAgentFirst: 'First quit the Citadel Agent on this computer, or ask the person who started it to quit it. It may still have your accounts open.',
    otherOptions: 'Other options',
  },
  /**
   * When the installed agent's changes stop being copied back into this browser's standby, for a
   * reason that is not an update, once it has lasted. An update in flight has its own words, which
   * load with the notice (mobile-onboarding/mirror-notice.ts UPDATE_LANDING_COPY).
   */
  notCopying: {
    notice: 'Changes made through the Citadel Agent are not being copied to this browser right now. Citadel keeps trying.',
    pageOutdated: 'This page is older than the Citadel Agent, so changes are not being copied to this browser. Reload the page.',
    dismissLabel: 'Hide this notice',
  },
  /** When what the browser's own agent did last cannot be read, with the installed one answering. */
  unreadBrowserStore: {
    heading: 'Citadel can’t read what it saved in this browser',
    waiting: 'Nothing is sent until it can, so that nothing is lost. Citadel keeps trying, and reloading the page may help.',
    goOn: 'You can also go on with the Citadel Agent on this computer. Messages you wrote in this browser that had not gone out may not be sent, and messages that only arrived here may be missing. You may have to sign in again. What this browser saved is not deleted.',
    goOnButton: 'Continue with the Citadel Agent',
    connecting: 'Connecting…',
  },
  noDevice: 'The agent runs on a desktop or laptop; this device cannot host one.',
  /** The connection dialog's "Not installed" state (connection-states.ts), words as approved 2026-12-13. */
  modal: {
    title: 'Get Citadel Agent',
    sentence: 'Citadel needs a small app on this computer to keep you connected.',
    buttons: { mac: 'Download for Mac', windows: 'Download for Windows', linux: 'Download for Linux (.deb)' },
    howToInstall: 'How to install',
    macNote: 'Apple Silicon and Intel · macOS 13 or later',
    /** A phone in a build without the in-page agent: nothing here can run one. */
    phone: {
      title: 'Open Citadel on a computer',
      sentence: 'Citadel Agent runs on Mac, Windows and Linux; there’s nothing to install on a phone.',
      copyLink: 'Copy link',
    },
  },
  mac: {
    button: 'Download Citadel for Mac',
    steps: [
      'Open the downloaded file.',
      'Drag Citadel Agent into Applications.',
      'Open Citadel Agent. It runs in your menu bar and starts when you log in.',
    ],
    note: 'For Apple Silicon and Intel Macs, macOS 13 or later.',
  },
  windows: {
    button: 'Download Citadel for Windows',
    steps: [
      'Open the downloaded file and follow the installer.',
      'Citadel Agent starts now, and again whenever you log in.',
    ],
    note: 'While the installer is unsigned, Windows may show “Windows protected your PC”. Choose More info, then Run anyway.',
  },
  linux: {
    debButton: 'Download for Ubuntu or Debian (.deb)',
    // The package installs a login entry but starts nothing (it has no postinst), so
    // the person has to open it once; "starts when you log in" alone left a fresh
    // install with no agent running until the next login.
    debSteps: [
      'Double-click the downloaded package to install it.',
      'Open Citadel Agent from your applications menu. From then on it starts when you log in.',
    ],
    appImageButton: 'Download AppImage (other distributions)',
    appImageSteps: [
      `Mark it executable: chmod +x ${LINUX_APPIMAGE_ASSET}`,
      `Then run it: ./${LINUX_APPIMAGE_ASSET}`,
      // The static type2 runtime needs only FUSE itself (/dev/fuse, fusermount3), which
      // desktop distributions have; containers and WSL often do not.
      `Where FUSE is unavailable (containers, WSL): ./${LINUX_APPIMAGE_ASSET} --appimage-extract-and-run`,
      `To start it when you log in: ./${LINUX_APPIMAGE_ASSET} --install-autostart`,
    ],
  },
  advanced: {
    toggle: 'Advanced setup',
    archivesHeading: 'Archives for every platform',
    runIntro: 'Once unpacked, run it with:',
    runRegion: 'Command to start the Citadel agent',
    runCopy: 'Copy the run command',
    runNote: 'Both flags matter: there is no default bind address, and the default account store is in-memory.',
    releases: 'All releases and checksums',
    attestation: 'The Linux downloads carry GitHub build attestations. To check a file was built by this project’s release workflow, run:',
    verifyRegion: 'Command to verify a download',
    verifyCopy: 'Copy the verify command',
    copied: 'Command copied',
  },
  /** A phone or tablet: the app is installed from the browser, and the agent runs inside it. */
  phone: {
    why: 'Installed, Citadel keeps your account on this device and can tell you when a message arrives. In a browser tab it can do neither.',
    install: {
      heading: 'Add Citadel to your Home Screen',
      iosSteps: [
        'Tap the Share button in the browser toolbar.',
        'Scroll down and tap Add to Home Screen.',
        'Tap Add, then open Citadel from your Home Screen.',
      ],
      menuSteps: [
        'Open the browser menu.',
        'Tap Install app, or Add to Home screen.',
        'Open Citadel from your Home Screen.',
      ],
      continueInBrowser: 'Continue in the browser for now',
      inviteHeading: 'Your invite',
      inviteBody: 'On iPhone and iPad the installed app starts empty. Copy your invite now and paste it when the app opens.',
      copyInvite: 'Copy invite',
    },
    installed: {
      heading: 'Citadel is installed',
      body: 'Open Citadel from your home screen or app list. Your invite is already there, so you can carry on where you left off.',
      continueInBrowser: 'Stay in the browser',
    },
    inApp: {
      iosHeading: 'Open this link in Safari',
      androidHeading: 'Open this link in Chrome',
      body: 'This link opened inside another app, which cannot install Citadel or keep you signed in.',
      iosSteps: ['Tap the menu or Share button in this app.', 'Choose Open in Safari, or Open in browser.'],
      androidButton: 'Open in Chrome',
      copyLink: 'Copy link',
      copyLinkHint: 'Or copy the link and paste it into your browser.',
    },
    handoff: {
      heading: 'Do you have an invite?',
      body: 'Paste the invite you copied in the browser, or type the workspace address.',
      paste: 'Paste invite',
      fieldLabel: 'Invite link or workspace address',
      submit: 'Continue',
      skip: 'I don’t have an invite',
      invalid: 'That is not an invite link or a workspace address.',
      pasteRefused: 'Pasting was not allowed. Long-press the field to paste, or type the address.',
    },
    agentUnavailable: {
      heading: 'Citadel cannot run on this phone yet',
      body: 'This version needs a computer. Open your invite on a computer to join.',
    },
    unsupported: {
      heading: 'This browser is not recognised',
      body: 'Open this link in Safari on iPhone or iPad, in Chrome on Android, or in a browser on a computer.',
    },
    storage: {
      heading: 'Keep your account on this device',
      body: 'Ask this device to keep Citadel’s data, so it is not cleared when space runs low. Without it you may have to sign in again.',
      allow: 'Keep my data',
      later: 'Not now',
    },
    copied: 'Copied',
    copyRefused: 'Copying was not allowed. Select the text and copy it instead.',
  },
  archiveLabels: {
    'macos-arm64': 'macOS (Apple Silicon)',
    'macos-x64': 'macOS (Intel)',
    'linux-x64': 'Linux (x64)',
    'windows-x64': 'Windows (x64)',
  } satisfies Record<AgentPlatform, string>,
} as const;

/** The attestation check, for a file the visitor names. */
export const VERIFY_COMMAND: string = `gh attestation verify <file> --repo ${RELEASE_REPO}`;
