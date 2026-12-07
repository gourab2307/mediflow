import { useState } from 'react';
import { Download, LoaderCircle } from 'lucide-react';
import { Button, InlineError } from './BillingUi.jsx';
import { useBillingAction } from './billingApi.js';

export function BillingDownload({ request, path, label, identifier }) {
  const { busy, run } = useBillingAction();
  const [feedback, setFeedback] = useState(null);

  function download() {
    run(async (signal) => {
      setFeedback(null);
      let url;
      let link;
      try {
        const { blob, filename } = await request(path, { pdf: true, signal });
        if (signal.aborted) return;
        url = URL.createObjectURL(blob);
        link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.append(link);
        link.click();
        setFeedback({ message: 'PDF download started.' });
      } catch (problem) {
        if (!signal.aborted) setFeedback({ error: true, message: problem.message || 'The PDF download could not be started.' });
      } finally {
        link?.remove();
        // Let the browser consume the object URL after the click.
        if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    });
  }

  return (
    <div className="min-w-0 space-y-1">
      <Button onClick={download} disabled={busy} aria-busy={busy}
        aria-label={identifier ? label + ' ' + identifier : label}>
        {busy ? <LoaderCircle size={16} aria-hidden="true" className="motion-safe:animate-spin" /> : <Download size={16} aria-hidden="true" />}
        {busy ? 'Generating PDF…' : label}
      </Button>
      {feedback?.error ? <InlineError>{feedback.message}</InlineError> :
        <p role="status" className="text-xs text-mf-muted">{feedback?.message}</p>}
    </div>
  );
}
