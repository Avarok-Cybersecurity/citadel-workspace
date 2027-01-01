import { Conduit } from './Conduit';

/** A panel that is being read, with nothing to measure: the loader and what it is waiting for. */
export function PanelLoader({ says }: { readonly says: string }): JSX.Element {
  return <Conduit place="panel" says={says} words="drawn" detail={null} progress={null} failed={false} actions={null} actionsWhenLong={null} />;
}
