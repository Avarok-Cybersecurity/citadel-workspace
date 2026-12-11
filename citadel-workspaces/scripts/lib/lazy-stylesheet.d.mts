import type { AtRule, Plugin, Root, Rule } from 'postcss';
import type { Config } from 'tailwindcss';

/** A class a sheet styles: its Tailwind position, specificity ("classes,elements") and declarations. */
export interface Utility { order: number; specificity: string; props: Map<string, string> }

export function utilities(root: Root): Map<string, Utility>;
export function overrides(early: Utility, late: Utility): boolean;
export function lazySheetPlan(paths: { landingConfigPath: string; lazyConfigPath: string }): Promise<{ landingConfig: Config; kept: string[] }>;
export function ruleKey(rule: Rule | AtRule): string;
export function dropRules(root: Root, landing: Root): void;
/** The plan, made once, on first call. */
export type Plan = () => Promise<{ landingConfig: Config; kept: string[] }>;
export function deferredPlan(paths: { landingConfigPath: string; lazyConfigPath: string }): Plan;
export function needsTailwind(root: import("postcss").Root): boolean;
export function plannedTailwind(plan: Plan): Plugin;
export function dropLandingRules(options: { landing: string; plan: Plan; lazy: readonly string[] }): Plugin;
