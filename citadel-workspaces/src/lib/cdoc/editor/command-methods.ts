/** What a command means beyond its record: the methods named after commands, and their effects on the session's state. */
import { COMMAND_OPCODES, type EditorCommand, type EditorCommandName, type EditorCommands, type EditorState, type StateOrigin } from './controller';

/** A local command's (or viewport report's) state: it may scroll the caret into view. */
export const LOCAL: StateOrigin = { kind: 'local' };

/** Whether an IME composition is open after `command`, given whether one was before. */
export function composingAfter(command: EditorCommand, was: boolean): boolean {
  if (command.name === 'compositionStart' || command.name === 'compositionUpdate') return true;
  return command.name === 'compositionCommit' || command.name === 'compositionCancel' ? false : was;
}

/**
 * One method per command name, each building that command; the type is EditorCommands by
 * construction (a name from COMMAND_OPCODES plus that command's own fields).
 */
export function commandMethods(execute: (command: EditorCommand) => Promise<EditorState>): EditorCommands {
  const entries: Array<[EditorCommandName, (args?: object) => Promise<EditorState>]> = (Object.keys(COMMAND_OPCODES) as EditorCommandName[]).map((name: EditorCommandName): [EditorCommandName, (args?: object) => Promise<EditorState>] => [
    name,
    (args?: object): Promise<EditorState> => execute({ ...args, name } as EditorCommand),
  ]);
  return Object.fromEntries(entries) as EditorCommands;
}
