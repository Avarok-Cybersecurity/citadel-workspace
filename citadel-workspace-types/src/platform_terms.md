# Citadel Workspace Terms of Use

**Version 5 · Effective January 14, 2027**

These Terms of Use ("Terms") are a binding agreement between you and **Avarok Corp**, a Delaware corporation ("Avarok", "we", "us"). They govern your use of Citadel Workspace, including the web application, the Citadel Agent software you install on your device, the hosted workspace servers, and related services (together, the "Service").

**Please read Section 15 carefully. It requires most disputes to be resolved by individual binding arbitration and waives class actions, unless you opt out within 30 days.**

By creating an account, joining a workspace, or using the Service, you agree to these Terms. If you do not agree, do not use the Service.

## 1. Who provides your workspace

Each workspace on the Service is created and administered by a customer of Avarok (the "Workspace Owner"), such as your employer, a school, or an individual. The Workspace Owner and the administrators it appoints ("Admins") decide who may join, what roles and permissions members have, and how the workspace is configured. The Workspace Owner may add its own terms ("Workspace Terms"), which you are asked to accept separately. If Workspace Terms conflict with these Terms, these Terms govern as between you and Avarok.

The Workspace Owner, not Avarok, is responsible for its workspace, its Admins, and its Workspace Terms. Your workspace account may be controlled by the Workspace Owner, which may suspend or remove it.

## 2. Eligibility and accounts

You must be at least 16 years old, or the minimum age required where you live to consent to these Terms without a parent or guardian, whichever is higher. If you use the Service on behalf of an organization, you confirm you are authorized to do so.

You are responsible for your account and for keeping your password, passkeys, devices, and any recovery material secure. The Service uses strong, end-to-end and post-quantum cryptography. **Because of that design, Avarok may be unable to recover your account, your keys, or your encrypted data if you lose your credentials or devices.** Tell your Admins, and us at security@avarok.net, promptly if you suspect unauthorized use.

## 3. How the Service handles your content

"Your Content" means messages, files, documents, and other material you submit through the Service.

- **End-to-end encrypted traffic.** Messages and files sent directly between members' agents are encrypted end to end. When a direct connection is not possible, they may pass through a relay we operate, still encrypted. Avarok does not have the keys to read this content.
- **Workspace data.** Some data is stored on the workspace server we host for the Workspace Owner, such as the workspace's structure, membership, roles, profile details you choose to provide, and content posted to shared workspace channels or storage. We process this data on the Workspace Owner's behalf and under its instructions.
- **Your device.** The Citadel Agent keeps data on your device, which you are responsible for securing.
- **Volunteer relaying.** You can choose to let your device carry encrypted traffic between two other members of your workspace when they cannot reach each other directly. Relaying is off until you turn it on, and you can set limits on how much you carry or turn it off at any time. Your device forwards only end-to-end encrypted data: it cannot read the messages, files or calls it carries, and it does not store them. While you relay, the two members you connect learn that your device carried their connection, and your device learns which two members it connected, how long the tunnel stayed open and how much data passed through it. In a browser, relaying stops while the tab is in the background. If you have turned on diagnostics, your device also reports whether each attempt to reach someone through a volunteer succeeded, naming the volunteer's account, as it already does for direct and relayed connections. It never reports the contents. By default, your own connections may also be carried through other members' volunteer relays when a direct connection isn't possible; their contents stay end-to-end encrypted, and you can choose "Never" under Connect through volunteers in Settings → Privacy.
- **VPN.** You can choose to send your device's internet traffic through a VPN server: one your workspace's admins advertise, or one a person you trust offers you. Whoever runs that server can see which sites and services your traffic goes to, though not the contents of connections that are themselves encrypted, such as websites that use HTTPS. Each server states what it records, which by default is only how much data each member sent and received, and you are shown this before you use it. If you volunteer, you can also choose to relay VPN traffic for members of your workspace: like other relayed traffic it stays encrypted, your device cannot read it, and it does not leave from your connection. If you run a VPN server, the traffic of the members it serves reaches the internet from your connection, under your address, and you are responsible for running it lawfully, for the records you choose to keep, and for answering complaints about traffic that leaves from it. Avarok does not operate VPN servers and does not see the traffic that passes through them.

You keep all rights you have in Your Content. You grant Avarok a worldwide, non-exclusive, royalty-free license to host, store, transmit, and process Your Content only as needed to provide, secure, and support the Service. Our handling of personal information is described in our Privacy Notice at https://work.avarok.net/legal/privacy.

## 4. Diagnostic logs (optional)

Sharing diagnostic logs is **off unless you turn it on**, and you can change your choice at any time in Settings → Privacy.

When it is on, your Citadel Agent periodically sends **warning and error log lines** about your use of that workspace, together with the agent version and operating system, to that workspace's server. These include the **warnings and errors the Citadel web app writes to your browser's console** (for example, an error message and where in the app's code it occurred), which the web app passes to your Citadel Agent; lines raised by browser extensions are left out. Before sending, the agent removes usernames, names, file names and paths, network addresses, host names, and secrets from every line. **Peer identifiers (numeric account IDs) are kept**, so connection problems between members can be diagnosed. Message content, file content, and encryption keys are never deliberately included, although an error message can occasionally quote text the app was handling when the error occurred.

Diagnostic logs also include **connection reports**: for each attempt to connect directly to another member, which kind of connection was used (direct, relayed through TURN, or relayed through the workspace server), how long each step took and why a step failed, and the type of network address translation on each side. Connection reports contain no network addresses; the other member's numeric account ID is kept.

The logs are stored on that workspace's server for the retention period its Admins set, up to 90 days, and within a per-member size limit. They can be read by the workspace's Admins and by Avarok **only while an Admin has granted Avarok support access**, and every read is recorded in an access log the Admins can see. Turning diagnostic logs off stops sending and deletes the logs stored for you in that workspace.

**Connection information (not optional).** To choose the cheapest working path for connections between members, the workspace server learns, whether or not diagnostic logs are on, which members connect to each other, when, how much data passes, and which kind of connection is used. When an app you allowed exchanges requests directly with another member's copy of that app, the server learns the same about those requests, but not their content. This information is used to route and meter connections and is not shared outside the Service.

## 5. The Citadel Agent software

Subject to these Terms, Avarok grants you a limited, personal, revocable, non-exclusive, non-transferable license to install and use the Citadel Agent on devices you own or control, solely to use the Service. Some components are provided under open-source licenses, and those licenses govern those components.

The Citadel Agent checks for and installs updates automatically. Each update is verified with Avarok's cryptographic signatures before it is installed. **You consent to these automatic updates.** Some features may not work without them.

The Citadel Agent runs a local service on your device that accepts connections only from that device. Do not expose it to a network or modify it to do so.

## 6. Acceptable use

You will not, and will not help others to:

1. break the law, or infringe or misappropriate anyone's rights, including intellectual property and privacy rights;
2. send or store content that is unlawful, exploits or endangers minors, harasses, threatens, defames, or incites violence;
3. distribute malware, spam, or phishing, or use the Service to defraud anyone;
4. access, probe, scan, or test the vulnerability of the Service, or breach or circumvent any security, authentication, rate limit, bot check, or quota, except under a written agreement with Avarok or Avarok's published security disclosure terms;
5. interfere with or disrupt the Service, other users, or the networks that carry it, including through denial-of-service attacks or excessive automated use;
6. access another person's account, workspace, or data without permission;
7. reverse engineer, decompile, or disassemble the Service, except where applicable law expressly allows it despite this restriction;
8. resell, sublicense, or provide the Service to third parties except as the Workspace Owner permits; or
9. use the Service to build a competing product, or copy its features or user interface.

We may investigate suspected violations and may remove content, suspend accounts, or cooperate with law enforcement where we are legally required to or believe in good faith it is necessary to prevent harm.

## 7. Export controls and sanctions

The Service includes encryption technology subject to United States export control and sanctions laws, including the Export Administration Regulations, and to the laws of other countries. You represent that you are not located in, organized under the laws of, or ordinarily resident in a country or region subject to comprehensive U.S. sanctions, and that you are not on any U.S. government list of prohibited or restricted parties. You will not export, re-export, or transfer the Service in violation of those laws.

## 8. Third-party services

The Service relies on third parties, such as our hosting and network providers, our payment processor, and a bot-protection service. Your use of features they provide may be subject to their terms. Avarok is not responsible for third-party services that Avarok does not control.

## 9. Feedback

If you send us suggestions or feedback, you grant Avarok a perpetual, irrevocable, worldwide, royalty-free license to use it without obligation to you.

## 10. Copyright complaints

If you believe content on the Service infringes your copyright, send a notice meeting the requirements of 17 U.S.C. § 512(c)(3) to our designated agent at Copyright Agent, Avarok Corp, 251 Little Falls Drive, Wilmington, DE 19808, security@avarok.net. We may remove content and terminate repeat infringers. Because end-to-end encrypted content is not accessible to Avarok, we may be unable to act on content we cannot see.

## 11. Suspension and termination

You may stop using the Service at any time. The Workspace Owner may remove you from its workspace. Avarok may suspend or terminate your access, with or without notice, if you breach these Terms, if required by law, or to protect the Service, its users, or others. Sections 3 (license to Your Content, to the extent needed to finish deleting it), 9, and 12 through 17 survive termination.

## 12. Disclaimers

**THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE". TO THE FULLEST EXTENT PERMITTED BY LAW, AVAROK DISCLAIMS ALL WARRANTIES, EXPRESS OR IMPLIED, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, AND NON-INFRINGEMENT. AVAROK DOES NOT WARRANT THAT THE SERVICE WILL BE UNINTERRUPTED, ERROR-FREE, OR SECURE, THAT MESSAGES OR FILES WILL BE DELIVERED, OR THAT DATA WILL NOT BE LOST. YOU ARE RESPONSIBLE FOR KEEPING YOUR OWN BACKUPS OF IMPORTANT DATA.**

## 13. Limitation of liability

**TO THE FULLEST EXTENT PERMITTED BY LAW: (A) AVAROK WILL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES, OR FOR LOST PROFITS, REVENUE, DATA, OR GOODWILL, EVEN IF ADVISED OF THEIR POSSIBILITY; AND (B) AVAROK'S TOTAL LIABILITY ARISING OUT OF OR RELATING TO THE SERVICE OR THESE TERMS WILL NOT EXCEED THE GREATER OF ONE HUNDRED U.S. DOLLARS (US $100) OR THE AMOUNTS YOU PAID AVAROK FOR THE SERVICE IN THE TWELVE MONTHS BEFORE THE EVENT GIVING RISE TO THE CLAIM.** These limits apply to all theories of liability and even if a remedy fails of its essential purpose. Some jurisdictions do not allow certain limitations, so some of them may not apply to you.

## 14. Indemnification

To the extent permitted by law, you will defend, indemnify, and hold harmless Avarok and its officers, directors, employees, and agents from any third-party claim, and related losses and costs (including reasonable attorneys' fees), arising out of Your Content, your use of the Service, or your breach of these Terms or of law.

## 15. Dispute resolution and arbitration

**Informal resolution first.** Before filing a claim, you and Avarok agree to try to resolve the dispute informally for 30 days after one side sends the other a written notice describing it. Send notices to Avarok at security@avarok.net and 251 Little Falls Drive, Wilmington, DE 19808.

**Binding individual arbitration.** Any dispute, claim, or controversy arising out of or relating to these Terms or the Service that is not resolved informally will be resolved by final and binding arbitration administered by the American Arbitration Association under its Consumer Arbitration Rules (or Commercial Arbitration Rules, if you use the Service for business purposes), before a single arbitrator. The Federal Arbitration Act governs this Section. The arbitration may be held by video or in the county where you live, or another location both sides agree on.

**Class action waiver.** **YOU AND AVAROK MAY BRING CLAIMS ONLY IN AN INDIVIDUAL CAPACITY, AND NOT AS A PLAINTIFF OR CLASS MEMBER IN ANY PURPORTED CLASS, COLLECTIVE, OR REPRESENTATIVE PROCEEDING.** The arbitrator may not consolidate claims or award relief to anyone other than the individual party.

**Exceptions.** Either side may bring an individual claim in small-claims court, and either side may seek injunctive relief in court to protect intellectual property or to stop unauthorized access to or misuse of the Service.

**Opt-out.** You may opt out of this arbitration agreement by emailing security@avarok.net within 30 days after you first accept these Terms, with your name, username, and a clear statement that you opt out of arbitration.

If the class action waiver is found unenforceable for a claim, that claim will be decided in court, not in arbitration.

## 16. Governing law and venue

These Terms are governed by the laws of the State of Delaware, without regard to its conflict-of-laws rules, and by applicable U.S. federal law. Subject to Section 15, the state and federal courts located in Delaware have exclusive jurisdiction, and you and Avarok consent to personal jurisdiction there. Nothing in these Terms limits consumer protections that cannot be waived under the law where you live.

## 17. General

- **Changes.** We may update these Terms. When we make material changes, we will update the version and ask you to accept the new version in the app. Until you do, optional features such as diagnostic logs are paused. If you do not accept, you must stop using the Service.
- **Entire agreement.** These Terms, together with any Workspace Terms you accept and our Privacy Notice, are the entire agreement between you and Avarok about the Service.
- **Assignment.** You may not assign these Terms without our consent. We may assign them in connection with a merger, acquisition, or sale of assets.
- **Severability and waiver.** If any provision is unenforceable, the rest remains in effect. A failure to enforce a provision is not a waiver.
- **No third-party beneficiaries.** Except as stated in Section 14, these Terms create no rights for third parties.
- **Notices.** We may send you notices through the Service or to the contact details you provide.
- **Contact.** Avarok Corp, 251 Little Falls Drive, Wilmington, DE 19808, security@avarok.net.
