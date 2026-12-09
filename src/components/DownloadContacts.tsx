import { useEffect, useState } from "react";
import { contactsExportUrl, getContactSummary, type ContactFilter, type ContactSummary } from "../lib/api";

// Block M1: the customer list as a file for Mailchimp. Owners only (the
// Leads screen shows the button to Owners, and the server refuses anyone
// else). Pick who to include, read how many are in the file and how many
// are left out, then download. Each download is written in the activity
// history on Settings > Team.
const CONTACT_FILTER_CHOICES: { key: ContactFilter; label: string; help: string }[] = [
  { key: "all", label: "All", help: "Everyone with an email: customers and leads." },
  { key: "booked", label: "Booked customers only", help: "People with a booking that was not cancelled." },
  { key: "leads", label: "Leads not booked", help: "People who asked or made an account and have no booking yet, or only a cancelled one." },
];

export function DownloadContacts({ onClose }: { onClose: () => void }) {
  const [filter, setFilter] = useState<ContactFilter>("all");
  const [summary, setSummary] = useState<ContactSummary | null>(null);
  const [failed, setFailed] = useState<{ filter: ContactFilter; message: string } | null>(null);
  useEffect(() => {
    let live = true;
    getContactSummary(filter)
      .then((s) => live && setSummary(s))
      .catch((err) => live && setFailed({ filter, message: err instanceof Error ? err.message : "That didn't load" }));
    return () => {
      live = false;
    };
  }, [filter]);
  const error = failed && failed.filter === filter ? failed.message : null;
  const choice = CONTACT_FILTER_CHOICES.find((c) => c.key === filter)!;
  return (
    <div className="add-lead-form" data-panel="download-contacts">
      <h3>Download contacts</h3>
      <p className="muted field-help">A CSV file ready to import into Mailchimp: one row per email address. People with no email and people who opted out of messages are left out.</p>
      <div className="filter-row" role="group" aria-label="Who to include">
        {CONTACT_FILTER_CHOICES.map((c) => (
          <button key={c.key} type="button" aria-pressed={filter === c.key} className={filter === c.key ? "btn-primary" : "btn-secondary"} onClick={() => setFilter(c.key)} data-contact-filter={c.key}>
            {c.label}
          </button>
        ))}
      </div>
      <p className="muted field-help">{choice.help}</p>
      {error && <p className="form-error">{error}</p>}
      {summary && summary.filter === filter && (
        <p aria-live="polite" data-contact-summary>
          <strong>
            {summary.contacts} {summary.contacts === 1 ? "contact" : "contacts"}
          </strong>{" "}
          in this file. {summary.sentence}
        </p>
      )}
      <div className="filter-row">
        {summary && summary.filter === filter && summary.contacts > 0 ? (
          <a className="btn-primary" href={contactsExportUrl(filter)} download>
            Download CSV
          </a>
        ) : (
          <button type="button" className="btn-primary" disabled>
            Download CSV
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={onClose}>
          Close
        </button>
      </div>
      <p className="muted field-help">Each download is recorded with your name and the time in Settings, Team, Recent changes.</p>
    </div>
  );
}
