import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { SETTING_ROW } from './setting-row';

/** Whether this device lets writing assistants into the page's text boxes (lib/writing-assistants.ts). */
export function WritingAssistantsRow({ allowed, onChange }: { allowed: boolean; onChange: (allowed: boolean) => void }): JSX.Element {
  return (
    <div className={SETTING_ROW}>
      <div className="min-w-0">
        <Label htmlFor="writing-assistants" className="text-sm font-medium">Allow writing assistants</Label>
        <p id="writing-assistants-what" className="text-xs text-muted-foreground">Tools such as Grammarly send what you type to their own servers. While this is off, Citadel asks them to stay out of its text boxes. It always asks them to stay out of passwords, recovery phrases and documents.</p>
        <p id="writing-assistants-limit" className="text-xs text-muted-foreground mt-1">A browser extension you gave access to this site can still read the page. To stop that, remove its access in your browser.</p>
      </div>
      <Switch id="writing-assistants" aria-describedby="writing-assistants-what writing-assistants-limit" checked={allowed} onCheckedChange={onChange} />
    </div>
  );
}
