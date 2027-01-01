/** The argument schemas of the `text` ops, for op-args.ts. */
import type { OpArgs } from '../sdk/generated/AbiConstants';
import type { TextKeep } from '../sdk/generated/TextKeep';
import type { TextState } from '../sdk/generated/TextState';
import { dialogAction } from './conversation-schemas';
import { array, nullable, str, struct, tagged, u32, type Schema } from './schema';

const keep: Schema<TextKeep> = struct<TextKeep>({ name: str, base: str });
const state: Schema<TextState> = tagged<TextState>(['saving'], { saved: struct({ revision: u32, base: str }), unsaved: struct({ why: str, actions: array(dialogAction) }), new: struct({ said: str }) });

export const textShow: Schema<OpArgs['TextShow']> = struct<OpArgs['TextShow']>({
  label: str, text: str, placeholder: str, read_only: nullable(str), max_bytes: u32, keep: nullable(keep), only_at: nullable(u32),
});
export const textMark: Schema<OpArgs['TextMark']> = struct<OpArgs['TextMark']>({ state });
