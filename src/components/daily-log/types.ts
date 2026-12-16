// ZP-1155: what every Daily Log form gets from the page. The page owns the one request in flight, the message and
// the error; each form owns its own fields and clears them only after its request succeeded, so a refused entry
// keeps everything the owner typed.
import type { LogSubmission } from '@/lib/daily-log-payloads';

export interface LogFormProps {
  /** Send the request. Resolves true when the server accepted it. */
  submit: (req: LogSubmission) => Promise<boolean>;
  /** Show why the form cannot be sent yet. */
  onInvalid: (message: string) => void;
  submitting: boolean;
  /** The form is on another tab: kept mounted so its fields survive a tab switch, but not shown. */
  hidden: boolean;
}
