// The app's own rules for how large the picture of a call is, for call-page.js: assemble.sh bundles
// them out of citadel-workspaces.
export { INITIAL_CONGESTION, applyDrop, applyReport, levelFor, videoPaused } from '../../../../citadel-workspaces/src/lib/call/congestion.ts';
export { PictureRates, PictureRoutes, applyRate, onNewRoute, rungThatFits } from '../../../../citadel-workspaces/src/lib/call/picture-rate.ts';
