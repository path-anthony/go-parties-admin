// Block M1: "Download contacts" on Leads is shown to Owners only, and the
// panel offers the three choices.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { DownloadContacts } from "./components/DownloadContacts.tsx";
import { LeadsInboxScreen } from "./components/screens/LeadsInboxScreen.tsx";
import { MeContext } from "./lib/me.ts";
import type { AdminUser } from "./lib/types.ts";

const leadsFor = (role: "Owner" | "Staff") =>
  renderToStaticMarkup(
    createElement(MeContext.Provider, { value: { me: { id: "u1", name: "Test", role } as unknown as AdminUser, refresh: () => undefined } }, createElement(MemoryRouter, { initialEntries: ["/leads"] }, createElement(LeadsInboxScreen))),
  );

test("an Owner sees Download contacts on Leads; Staff do not", () => {
  assert.match(leadsFor("Owner"), /data-action="download-contacts"[^>]*>Download contacts</);
  assert.ok(!leadsFor("Staff").includes("Download contacts"));
  assert.match(leadsFor("Staff"), /Add a lead/);
});

test("the panel offers All, Booked customers only and Leads not booked, with All picked", () => {
  const html = renderToStaticMarkup(createElement(DownloadContacts, { onClose: () => undefined }));
  for (const label of ["All", "Booked customers only", "Leads not booked"]) assert.ok(html.includes(`>${label}</button>`), label);
  assert.match(html, /aria-pressed="true"[^>]*data-contact-filter="all"/);
  assert.match(html, /opted out of messages are left out/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>Download CSV/, "no download until the count has loaded");
});
