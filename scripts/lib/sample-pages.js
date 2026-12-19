/**
 * The Docwiz Sample Library, as source. One definition serves two consumers: the seeding script
 * that creates the pages on the site, and the labelled-measurement harness that runs the analyzer
 * over the same text offline. Keeping them together is what makes the published numbers and the
 * demo space the same corpus.
 */

const p = (html) => html;
export const SAMPLE_PAGES = [
  {
    title: 'Q3 Launch Plan — Northwind Migration',
    body: p(`<h2>Objective</h2><p>Migrate the billing ledger to the Northwind platform without interrupting customer invoicing.</p>
<h2>Decision</h2><p>We will migrate the billing ledger to the Northwind platform in March 2027 and retire the legacy reconciliation job in the same quarter.</p>
<h2>Budget</h2><p>The approved migration budget is $240,000, including a $40,000 contingency reserve.</p>
<h2>Requirements</h2><p>The migration must keep p99 latency below 150 ms during peak hours. Every migration step must be reversible within 30 minutes.</p>
<h2>Deadlines</h2><p>Cutover must complete before 31 March 2027. The final cutover checklist is due on 10 March 2027.</p>
<h2>Risks</h2><p>If the sandbox refresh slips past 15 February, cutover will miss the Q1 window. The historical reconciliation workstream currently has no confirmed owner.</p>
<h2>Actions</h2><p>Priya Raman to confirm the rollback plan by 20 January 2027. Dana Okafor to brief the support team on the new invoice flow.</p>
<h2>Open questions</h2><p>It is still unclear who owns the historical reconciliation workstream.</p>`),
  },
  {
    title: 'Decision Record — Northwind Billing Platform',
    body: p(`<h2>Context</h2><p>The legacy billing ledger requires manual month-end reconciliation and cannot produce audit-ready invoice history.</p>
<h2>Decision</h2><p>We adopt Northwind as the billing platform of record and retire the legacy ledger in Q2 2027.</p>
<h2>Consequences</h2><p>All invoices must be reproducible from the ledger for seven years. The platform team owns the migration runbook.</p>
<h2>Risks</h2><p>Northwind's EU data residency option has not been contracted yet, and its absence may block European customers.</p>
<h2>Dependencies</h2><p>Cutover depends on the March reconciliation pilot.</p>
<h2>Actions</h2><p>Dana Okafor to obtain legal review of the Northwind data processing addendum by 10 February 2027.</p>`),
  },
  {
    title: 'Vendor Agreement — Northwind Master Services Summary',
    body: p(`<h2>Commercial terms</h2><p>The annual subscription fee is $180,000 with a 4% uplift on renewal. Late payment interest accrues at 1.5% per month.</p>
<h2>Term and termination</h2><p>Either party may terminate for convenience with 90 days written notice. The initial term ends on 1 July 2027.</p>
<h2>Obligations</h2><p>The supplier must maintain SOC 2 Type II certification for the term. The supplier must notify the customer of any security incident within 48 hours.</p>
<h2>Liability</h2><p>The liability cap is limited to fees paid in the previous 12 months, except for breaches of confidentiality.</p>`),
  },
  {
    title: 'Security Standard — Data Retention',
    body: p(`<h2>Retention requirements</h2><p>Customer audit logs must be retained for 18 months and encrypted at rest. Backups must be encrypted with customer-managed keys.</p>
<h2>Access reviews</h2><p>Access reviews for production systems must be completed every quarter.</p>
<h2>Risks</h2><p>The legacy archive still stores unencrypted exports from 2024, which creates a reportable exposure until purged.</p>
<h2>Actions</h2><p>Marcus Lee to migrate remaining log archives to the restricted storage tier by 28 February 2027.</p>`),
  },
  {
    title: 'Operations Handbook — Audit Evidence',
    body: p(`<h2>Audit logs</h2><p>Audit logs are deleted after 12 months unless a legal hold is applied.</p>
<h2>Access reviews</h2><p>Operations must produce the access review report before each external audit.</p>
<h2>Risks</h2><p>Legal hold requests are tracked in email and can be missed when the requester is on leave.</p>
<h2>Actions</h2><p>The Q1 access review must be completed by 15 January 2027. Operations team to maintain a single register of legal holds.</p>`),
  },
  {
    title: 'Incident Postmortem — Search Outage 14 November',
    body: p(`<h2>Summary</h2><p>The search cluster failure removed results for 47 minutes and affected all customers in EU-West.</p>
<h2>Root cause</h2><p>The root cause of the stale replica promotion is still under investigation.</p>
<h2>Decisions</h2><p>We will stop deploying index mapping changes on Fridays.</p>
<h2>Action items</h2><p>Dana Okafor to add automated failover tests to the release pipeline by 15 December 2026. Priya Raman owns the follow-up on alert thresholds for index lag.</p>
<h2>Deadlines</h2><p>Remediation items must be closed before the next quarter. The incident review is scheduled for 1 December 2026.</p>`),
  },
  {
    title: 'Onboarding Policy — New Joiners',
    body: p(`<h2>Requirements</h2><p>Every new joiner must complete security awareness training within 10 working days of their start date. A buddy must be assigned to each new joiner for the first 30 days.</p>
<h2>Deadlines</h2><p>Line managers must request equipment at least 5 working days before the start date.</p>
<h2>Open questions</h2><p>It is unclear whether contractors require the same access approval as permanent employees.</p>
<h2>Actions</h2><p>People Operations to review the onboarding checklist each quarter. Dana Okafor to update the manager handbook by 31 January 2027.</p>`),
  },
  {
    title: 'Campaign Brief — Spring Pipeline',
    body: p(`<h2>Audience</h2><p>We will focus the campaign on mid-market finance teams evaluating audit-ready billing tools.</p>
<h2>Budget</h2><p>The campaign budget is $75,000 with no additional spend approved.</p>
<h2>Deadlines</h2><p>All creative assets must be delivered by 20 February 2027. Partner webinars begin on 2 March 2027.</p>
<h2>Risks</h2><p>If the pricing page is not live by 1 March, the launch campaign cannot start.</p>
<h2>Actions</h2><p>Dana Okafor to brief the agency on the revised messaging by 5 February 2027.</p>`),
  },
  {
    title: 'Architecture Note — Ledger Service Migration',
    body: p(`<h2>Decision</h2><p>The ledger service will move to the managed event bus in Q2 2027.</p>
<h2>Requirements</h2><p>Dual writes must remain enabled until reconciliation shows zero variance for 30 days.</p>
<h2>Risks</h2><p>The current event schema has no version field, which could break replay during the migration.</p>
<h2>Dependencies</h2><p>The migration depends on the security review of the event bus.</p>
<h2>Actions</h2><p>Marcus Lee to add schema versioning before the migration begins.</p>`),
  },
  {
    title: 'Runbook — Payment Reconciliation',
    body: p(`<h2>Schedule</h2><p>Reconciliation must run every weekday before 07:00 UTC. Month-end reconciliation must be completed by the second working day of the following month.</p>
<h2>Escalation</h2><p>The on-call engineer must escalate any variance over $10,000 to Finance immediately.</p>
<h2>Risks</h2><p>Manual retries can create duplicate ledger entries.</p>
<h2>Questions</h2><p>Should failed batches be retried automatically or after manual review?</p>`),
  },
  {
    title: 'Operations Handover — Q4',
    body: p(`<h2>Decisions</h2><p>Weekly operations reviews will move to Tuesday afternoons from January.</p>
<h2>Actions</h2><p>Priya Raman to hand over the vendor renewal calendar to Marcus Lee by 18 December 2026.</p>
<h2>Deadlines</h2><p>The annual disaster recovery test must be scheduled before 31 January 2027.</p>
<h2>Risks</h2><p>Three supplier contracts expire in January and have no assigned owner.</p>
<h2>Open questions</h2><p>Who will own the incident communications rota next quarter?</p>`),
  },
  {
    title: 'Finance Policy — Purchase Approvals',
    body: p(`<h2>Approval thresholds</h2><p>Any purchase over $25,000 requires approval from two budget holders. The delegated approval limit for team leads is $5,000.</p>
<h2>Requirements</h2><p>Purchase orders must be raised before the supplier invoice is processed.</p>
<h2>Compliance risk</h2><p>Split purchases to avoid approval thresholds are a compliance breach.</p>
<h2>Actions</h2><p>Finance to publish the updated approval matrix by 15 January 2027.</p>`),
  },
  {
    title: 'Steering Committee Minutes — 8 December 2026',
    body: p(`<h2>Decisions</h2><p>The committee approved a contingency budget of $40,000 for the Northwind migration. The go/no-go review will take place on 10 March 2027.</p>
<h2>Risks</h2><p>The legal review of the data processing addendum is behind schedule.</p>
<h2>Actions</h2><p>Priya Raman to present the final cutover checklist at the go/no-go review.</p>
<h2>Open questions</h2><p>The committee still needs to confirm who signs off the rollback plan.</p>`),
  },
  {
    title: 'Procurement Tracker — Renewal Summary',
    body: p(`<h2>Renewal</h2><p>The Northwind contract renews on 1 July 2027. The renewal notice period is 90 days, so notice must be served by 2 April 2027.</p>
<h2>Cost</h2><p>The projected renewal cost is $187,200.</p>
<h2>Actions</h2><p>Procurement to start renewal negotiations by 1 March 2027.</p>
<h2>Open questions</h2><p>Do we intend to exercise the renewal option or re-tender?</p>`),
  },
];
