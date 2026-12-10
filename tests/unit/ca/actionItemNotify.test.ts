import { describe, expect, it, vi } from "vitest";

import { newAssignees, notifyNewAssignees, notifyNewAssigneesSafely, type ActionItemNotifyDeps } from "@/lib/ca/actionItemNotify";
import type { CaActionItemSink, CaRepository } from "@/lib/ca/contracts";
import { escapeHtml, renderBrandedEmail, renderEmailCard } from "@/lib/ca/email/brandedEmail";
import type { CaEmail, CaMailer } from "@/lib/ca/email/mailer";
import { createMockCaRepository } from "@/repositories/ca/mockCaRepository";
import type { CaProjectSourceKind } from "@/types/ca";

import { actionItem, pin, PROJECT, reportInput } from "./fixtures";

/**
 * Assignment emails for action items that stay in Field Reports. Mail goes to
 * a recording stand-in; nothing leaves the test.
 */

const ORIGIN = "https://fieldreports.example.com";
const T = (minutes: number) => new Date(Date.UTC(2026, 11, 7, 12, minutes)).toISOString();

function recordingMailer() {
  const sent: CaEmail[] = [];
  const mailer: CaMailer = {
    kind: "log",
    async send(email) {
      sent.push(email);
    },
  };
  return { mailer, sent };
}

/** Only its presence matters here: an item is mirrored when there is a sink and the project is linked. */
const SINK = { kind: "mock" } as CaActionItemSink;

async function setUp(source: CaProjectSourceKind = "manual", sink: CaActionItemSink | null = SINK) {
  const repo: CaRepository = createMockCaRepository({ dataDir: null });
  await repo.projects.create({ projectNumber: PROJECT, name: "Elementary School 01", source }, "eng@parkhill.com");
  await repo.reports.create({ ...reportInput(), discipline: "electrical" });
  await repo.pins.upsert(pin("capin_1", { label: "Mech room 110", note: "Valve <leaking> & tagged." }));
  const { mailer, sent } = recordingMailer();
  const deps: ActionItemNotifyDeps = { repo, sink, mailer };
  return { repo, deps, sent };
}

const NOTICE = { assignedBy: "Brett Rodgers", origin: ORIGIN };

describe("newAssignees", () => {
  it("is everyone on a new item, or one switched back on; otherwise only those added", () => {
    const after = actionItem("capin_1", { assignees: ["a@x.com", "B@x.com"] });
    expect(newAssignees(undefined, after)).toEqual(["a@x.com", "b@x.com"]);
    expect(newAssignees(actionItem("capin_1", { assignees: ["a@x.com"], deleted: true }), after)).toEqual(["a@x.com", "b@x.com"]);
    expect(newAssignees(actionItem("capin_1", { assignees: ["A@x.com"] }), after)).toEqual(["b@x.com"]);
    expect(newAssignees(actionItem("capin_1", { assignees: ["a@x.com", "b@x.com", "c@x.com"] }), after)).toEqual([]);
  });
});

describe("notifyNewAssignees", () => {
  it("emails the new assignees of an item on a hand-entered project, in the branded template", async () => {
    const { deps, sent } = await setUp("manual");
    const after = actionItem("capin_1", { assignees: ["gc@x.com", "sub@x.com"], dueDate: "2026-12-31", clientUpdatedAt: T(1) });
    expect(await notifyNewAssignees(deps, undefined, after, NOTICE)).toEqual({ status: "sent", to: ["gc@x.com", "sub@x.com"] });

    expect(sent).toHaveLength(1);
    const [email] = sent;
    expect(email.to).toEqual(["gc@x.com", "sub@x.com"]);
    expect(email.subject).toBe(`Action Item Assigned - ${PROJECT} - Elementary School 01`);
    for (const body of [email.text, email.html]) {
      expect(body).toContain("Brett Rodgers assigned you an Action Item.");
      expect(body).toContain("Mech room 110");
      expect(body).toContain("001 · Electrical");
      expect(body).toContain("Dec 31, 2026");
      expect(body).toContain("Open");
    }
    const link = `${ORIGIN}/field-reports/${encodeURIComponent(PROJECT)}/reports?report=carep_1&step=capture`;
    expect(email.text).toContain(link);
    expect(email.html).toContain(`href="${link.replace("&", "&amp;")}"`);
    expect(email.text).toContain("Valve <leaking> & tagged.");
    // Typed text is escaped in the HTML.
    expect(email.html).toContain("Valve &lt;leaking&gt; &amp; tagged.");
    expect(email.html).not.toContain("<leaking>");
    expect(email.html).toContain("#C8102E"); // the Parkhill red rule
    expect(email.html).toContain("Field Reports App");
  });

  it("emails only the people added by an edit", async () => {
    const { deps, sent } = await setUp("manual");
    const before = actionItem("capin_1", { assignees: ["gc@x.com"], clientUpdatedAt: T(1) });
    const after = actionItem("capin_1", { assignees: ["gc@x.com", "sub@x.com"], clientUpdatedAt: T(2) });
    expect(await notifyNewAssignees(deps, before, after, NOTICE)).toEqual({ status: "sent", to: ["sub@x.com"] });
    expect(sent[0].to).toEqual(["sub@x.com"]);

    // Someone removed, nobody added: nothing.
    const fewer = actionItem("capin_1", { assignees: ["sub@x.com"], clientUpdatedAt: T(3) });
    expect(await notifyNewAssignees(deps, after, fewer, NOTICE)).toEqual({ status: "skipped", reason: "nobody-new" });
    expect(sent).toHaveLength(1);
  });

  it("leaves items the CA app emails about to the CA app", async () => {
    const { deps, sent } = await setUp("ca-app");
    const after = actionItem("capin_1", { assignees: ["gc@x.com"] });
    expect(await notifyNewAssignees(deps, undefined, after, NOTICE)).toEqual({ status: "skipped", reason: "mirrored" });
    expect(sent).toHaveLength(0);

    // A linked project with no CA app configured keeps its items here: emailed here.
    const unmirrored = await setUp("ca-app", null);
    expect(await notifyNewAssignees(unmirrored.deps, undefined, after, NOTICE)).toMatchObject({ status: "sent" });
  });

  it("sends nothing for an edit that lost, an item switched off, or with no mail set up", async () => {
    const { deps, sent } = await setUp("manual");
    const stored = actionItem("capin_1", { assignees: ["gc@x.com"], clientUpdatedAt: T(5) });
    // The server kept its newer copy: the same version comes back.
    expect(await notifyNewAssignees(deps, actionItem("capin_1", { clientUpdatedAt: T(5) }), stored, NOTICE)).toEqual({
      status: "skipped",
      reason: "lost",
    });
    expect(
      await notifyNewAssignees(deps, undefined, actionItem("capin_1", { assignees: ["gc@x.com"], deleted: true }), NOTICE),
    ).toEqual({ status: "skipped", reason: "deleted" });
    expect(await notifyNewAssignees({ ...deps, mailer: null }, undefined, stored, NOTICE)).toEqual({
      status: "skipped",
      reason: "no-mailer",
    });
    expect(sent).toHaveLength(0);
  });

  it("never throws when the mail server fails", async () => {
    const { deps } = await setUp("manual");
    const failing: CaMailer = { kind: "smtp", send: () => Promise.reject(new Error("Connection refused")) };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(
      notifyNewAssigneesSafely(() => ({ ...deps, mailer: failing }), undefined, actionItem("capin_1", { assignees: ["gc@x.com"] }), NOTICE),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("assignment email not sent"), "Connection refused");
  });
});

describe("branded email", () => {
  it("escapes every value and leaves out empty rows", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    const card = renderEmailCard({ rows: [{ label: "Due", value: "" }, { label: "Status", value: "<b>Open</b>" }] });
    expect(card).not.toContain("Due");
    expect(card).toContain("&lt;b&gt;Open&lt;/b&gt;");
    const html = renderBrandedEmail({ title: "T & T", lead: "Hi", sections: [false, { text: "x" }], signature: "Field Reports App" });
    expect(html).toContain("T &amp; T");
    expect(html).toContain("#2D2926");
    expect(html).toMatch(/Field Reports App<\/strong><br>\s*<strong[^>]*>Parkhill/);
  });
});
