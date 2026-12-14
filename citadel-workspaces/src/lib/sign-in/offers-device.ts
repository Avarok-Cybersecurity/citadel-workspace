/**
 * Whether a failed sign-in should offer "Sign in with another device": this device holds no
 * account of that name, or the workspace would not take this device's copy of it. Typing
 * anything else cannot help with either; another device that is signed in can. The main sign-in
 * (useLoginHandler) and the consent pop-up (oauth-popup/consent-state) both ask this.
 */
import { SignInServerRefusal } from '@/lib/sessions/sign-in-server';
import { RefusedDevice } from './refused-device';

export const offersDeviceSignIn = (error: unknown): boolean =>
  error instanceof RefusedDevice || (error instanceof SignInServerRefusal && error.reason === 'no_such_account');
