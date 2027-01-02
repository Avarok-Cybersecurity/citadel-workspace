/** The argument schema of an app's report of its work, for op-args.ts. */
import type { OpArgs } from '../sdk/generated/AbiConstants';
import type { WorkHost } from '../sdk/generated/WorkHost';
import type { WorkStep } from '../sdk/generated/WorkStep';
import type { WorkUnit } from '../sdk/generated/WorkUnit';
import { array, bool, str, struct, tagged, u32, type Schema } from './schema';

const host: Schema<WorkHost> = tagged<WorkHost>(['server'], { member: struct({ username: str }) });
const step: Schema<WorkStep> = tagged<WorkStep>(['waiting', 'lost', 'here'], { sent: struct({ to: host, bytes: u32 }), back: struct({ bytes: u32 }), checked: struct({ right: bool }) });
const unit: Schema<WorkUnit> = struct<WorkUnit>({ id: u32, step });
export const reportWork: Schema<OpArgs['ReportWork']> = struct<OpArgs['ReportWork']>({ units: array(unit) });
