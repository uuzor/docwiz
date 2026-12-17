# docwiz

An AI-powered document intelligence layer that understands documents, automatically identifies important information, applies semantic labels, and lets teams interact with those labels directly inside their documents.

The source document says not to invent authorship with AI and to use Atlassian's real version history and metadata. Teamwork Graph strengthens that point. Instead of only tagging a passage as an "Action item," the app can resolve the owner and linked Jira issues from the graph, so each tag links to real people and work.

I would expand this into a context-aware document intelligence and annotation system.

The interesting thing about your direction is that tags don't have to describe only what a document is about. They can describe:
- What information is important.
- Who is responsible for it.
- What changed.
- Where it came from.
- How urgent or sensitive it is.
- What needs to happen next.
This creates a much richer system than conventional document tagging.

I would organize the tagging system into several dimensions.
1. Importance and priority tags
These communicate the significance of specific information within a document.
Critical
Critical

Information that could cause serious consequences if overlooked.

Examples: contractual penalties, security vulnerabilities, major financial exposure.
High
High

Important information requiring attention or action.

Examples: upcoming deadlines, major project dependencies.
Medium
Medium

Relevant information that should be tracked.

Examples: pending approvals, resource requirements.
Low
Low

Contextual information with limited immediate impact.

Examples: supplementary notes, optional recommendations.

One important distinction: priority should be separate from urgency. Something can be critical but not immediately due, or low impact but urgently time-sensitive.
2. Document activity and authorship tags
This is where your idea becomes particularly interesting.

You mentioned tracking who edited what and where. I would introduce an authorship and change intelligence layer.
Tag	Meaning
Created by	Original author of a passage
Modified by	Person who last changed it
Recently edited	Recently modified content
Major revision	Substantial change in meaning
New addition	Newly inserted information
Deleted information	Previously existing content removed
Conflicting edit	Changes that contradict another section
Unverified edit	Modification requiring review
Imagine opening a Confluence document and seeing:
Document activity
JD

John Doe

Modified project budget section · 2 hours ago

Major revision

AM

Anna Miller

Added delivery deadline · Yesterday

New addition


The important technical detail: don't invent authorship using AI. Use Atlassian's actual version history, page activity and available author metadata to establish who changed what. AI can then interpret the significance of those changes.
3. Information type tags
These tell users what kind of information a passage contains.
Tag	What it identifies
Decision	An agreed decision or conclusion
Action item	Something someone needs to do
Deadline	A date or time-sensitive obligation
Financial	Costs, budgets, payments, liabilities
Risk	Potential threats or negative outcomes
Requirement	A condition that must be satisfied
Dependency	Something dependent on another task or event
Question	An unresolved question
Recommendation	A proposed course of action
Evidence	Supporting facts, references or data
Exception	Something outside the normal process
Milestone	An important project achievement
This is especially useful because employees can search for all decisions, outstanding actions or risks across an entire Confluence workspace.
4. Status and workflow tags
These tell users what state a piece of information is in.
- Pending
   Awaiting action.
- Resolved
   Issue has been addressed.
- Overdue
   Deadline has passed.
- In progress
   Currently being worked on.
- Under review
   Requires verification.
- Approved
   Formally accepted.
- Rejected
   Not accepted.
- Blocked
   Cannot progress.
- Superseded
   Replaced by newer information.
An interesting feature would be automatically detecting when a previously unresolved question has been answered elsewhere in the document or workspace.
5. Sensitivity and access tags
This is important for enterprise environments.
Tag	Purpose
Confidential	Sensitive internal information
Restricted	Limited-access information
Public	Safe for external distribution
Personal data	Contains personal information
Financially sensitive	Contains sensitive financial details
Legal privilege	Potentially privileged legal material
Security sensitive	Contains security-related information
These should be treated as classification indicators, not as actual access controls. Your app should respect Confluence permissions rather than independently granting or restricting access.
6. Source and confidence tags
This is one of my favourite additions because it makes the AI more trustworthy.

Imagine the AI extracts a financial commitment from a document. Users should know whether it is explicitly stated, inferred, or uncertain.
AI extraction provenance
Explicitly stated
High confidence

Directly mentioned in the original document.
AI inferred
Review

Derived from context, rather than directly stated.
Needs verification
Unverified

Ambiguous, contradictory or incomplete information.
Human verified
Verified

A user has confirmed the extracted information.

This gives your application an important differentiator: explainable document intelligence.
7. Location and relationship tags
Every annotation should know exactly where it belongs.

For example:
- Document: Vendor Agreement.
- Section: Payment Terms.
- Paragraph: 4.
- Position: Specific sentence.
- Related section: Termination.
- Related document: Vendor Policy.
- Related issue: Jira-124.
You can also identify relationships between passages:
- Contradicts another statement.
- References another document.
- Updates an earlier decision.
- Depends on another commitment.
- Duplicates existing information.
This could become a powerful knowledge graph across an organization's documents.
8. Change impact intelligence
I would give this its own feature rather than making it just another tag category.

Whenever a document changes, your application can compare versions and determine:
1. What was added?
2. What was removed?
3. What changed in meaning?
4. Did the change affect a previously identified critical item?
5. Does the change invalidate an earlier decision or commitment?
For example, a project budget changes from $50,000 to $80,000.

Your application could produce:
Change detected
High impact

+$30,000
Budget increased by 60%

Impact assessment
- Previous budget: $50,000
- Updated budget: $80,000
- Change: +60%
- Requires budget approval: Potentially
- Previous approval: May need reassessment
Review recommended

This turns your application into something that actively monitors organizational knowledge instead of just analyzing documents once.
9. Bringing everything together: the tagging architecture
I would avoid treating every tag as an independent label. Build a structured taxonomy with distinct dimensions.
Document intelligence taxonomy
1. Priority
Critical
High
Medium
Low


2. Information type
Decision
Risk
Action
Financial
Deadline
Requirement


3. Activity
Created by
Modified by
New addition
Major revision


4. Workflow status
Pending
Resolved
Overdue
Under review


5. Sensitivity
Confidential
Restricted
Public
Personal data


6. Verification
Human verified
AI inferred
Needs verification


7. Relationships
Contradiction
Reference
Dependency
Duplicate



10. The features I would prioritize for the hackathon
There is a danger of building too many tagging features and losing the actual product. I would prioritize these:
Feature	Priority
AI automatic semantic tagging	Essential
Critical / High / Medium / Low classification	Essential
Inline highlighting and annotations	Essential
Author and edit history attribution	Essential
Entity, date and commitment extraction	Essential
AI confidence and human verification	Essential
Document change detection	High
Cross-document search by tags	High
Contradiction detection	High
Sensitivity classification	High
Jira action creation	High
Knowledge graph relationships	Later
11. One more idea: a document intelligence dashboard
Rather than forcing users to open every document, give teams an overview of what is happening across their knowledge base.
operionos.com


The dashboard could show:
- Critical information identified across documents.
- Documents with the most unresolved risks.
- Recently modified critical passages.
- Outstanding decisions and action items.
- Documents containing conflicting information.
- Recently added confidential information.
- Changes requiring human review.
This gives managers a reason to use the product continuously.
My strongest product recommendation
I would organize the product around three major capabilities:
Understand

AI reads and understands documents, extracting entities, concepts, obligations, decisions and important information.Annotate

AI and users apply semantic labels, priorities, authorship, workflow states, provenance and relationships directly to passages.Act

Teams search, monitor changes, resolve issues, track commitments and trigger workflows based on identified information.
The bigger vision: Every document becomes a living, structured knowledge source that an organization can understand, monitor and act upon.

I would call the product something like ContextLayer, DocuSense, or Markup AI.

One architectural decision worth making early: represent every annotation as a structured object containing the source document, exact text span, tag category, priority, author, timestamp, confidence, verification status and relationships. That will make all these features work together rather than becoming disconnected tagging features.


# Resources

TOOLS AND TECHNOLOGIES
1. Set up your dev environment
Get a free, pre-configured development site with Jira, Confluence, Jira Service Management, Rovo Enterprise, Studio, and seeded demo data. Your site is available for 90 days and ready for building and testing your Codegeist app.

a) Check Node.js

Make sure you have Node.js 20 or later installed:

node --version npm --version
If you need to install or update Node.js, visit nodejs.org.

b) Install the Forge CLI

npm install -g @forge/cli

forge --version

c) Create an API token and log in

Go to Atlassian API tokens.
Click Create API token and give it a name (e.g., codegeist26).
Copy your token, then run:
forge login
Enter your Atlassian email and paste your API token when prompted.

d) Provision your development site

forge site provision
This creates your dedicated development site and displays its name, URL, and expiration date once ready.

You can press Ctrl+C while provisioning. The process will continue in the background. Run forge site provision again at any time to check its status or retrieve your site URL.

Note: You can only have one active provisioned site at a time. If you already have one, the command will display your existing site instead of creating a new one. Use the same site for all your apps.

e) Verify your setup

Open your development site URL and confirm that:

Jira loads and you can create an issue.
Confluence loads at /wiki and you can create a page.
Rovo Chat is available.
When you're ready to install your Forge app, run:

forge install --demo-site
 

2. Brainstorm what project you want to build
Draw inspiration from challenges that you and your team are facing today, and frame them against the prize categories.

Prize Categories:

Apps for Software Teams — Give dev teams the context to ship with confidence. Think smarter code reviews, deployment awareness, issue triage that actually understands what matters.

Apps for Business Teams — Give business teams the context to act decisively. Help colleagues in marketing, sales, HR, finance, support, or legal move faster with the right information in front of them.

Apps for Specialized Industries — Give experts in healthcare, finance, manufacturing, automotive, or other fields the context to do their best work. Turn insider knowledge into solutions built for your world.

Looking at apps across various categories in the Atlassian Marketplace can also be helpful for inspiration and refining your ideas.

Bonus Prizes:

Best Agents - Rovo/Assignable agents: All Eligible Submissions that's a Forge app including the rovo:agent module, the rovo:agentConnector module, or apps with reusable rovo:skill and rovo:action modules that other agents can invoke as tools.

Best app with MCP: All Eligible Submissions that’s a Forge app that exposes tools via the Rovo MCP server using the rovo:mcp module. These can also be combined with open-source skill.md files which users can add to their third party agents.

Best apps with Teamwork Graph integration: All Eligible Submissions that connects data into the graph and/or consumes data from the Teamwork Graph API.

Best Marketplace published app: All Eligible Submissions that are published to the Marketplace or submitted for listing. Provide either the link to the listing or link to the Marketplace review ticket

Apps in the Atlassian Marketplace:
Software Development: Apps that support every stage of the software development life cycle, from planning, building, testing, deployment, to observability

IT Support: Apps that help improve support SLAs, asset management, and the customer experience

Sales and customer relations: Apps that help business teams work better together, from product launches, managing marketing campaigns, employee on-boarding, to forecasting results

Artificial Intelligence apps: Apps powered by AI and ML to help boost efficiency and delivery.

3. Bootstrap your project with sample apps
Sample apps and tutorials by product, published in the developer docs:

Jira

Jira Service Management

Confluence

Bitbucket

Compass

Rovo (AI-powered virtual agents)

Other useful sample apps/tutorials:

Confluence page summarizer and space index organizer

Forge Bulk Issue Ops

Forge AI Sprint Builder

4. Forge Resources and API Documentation
Documentation
Getting Started with Forge: First time building a Forge app? Build your first hello world for Jira.

Tutorials and Guides: A collection of useful tutorials that dive deeper into various Forge features and capabilities

developer.atlassian.com: The home page for all Atlassian platform and product API docs

Forge Realtime EAP: Try one of Forge’s newest and most highly requested services.

Video
Codegeist 2026 - Getting Started The essential steps needed to quickly set up your dev environment.

Atlassian Developer YouTube Channel: From 5-minute tutorials that break down the fundamentals of Forge, livestreams with coding demos, Forge deep dives, to more targeted topics for everything to do with Forge.

Customizing Confluence Cloud with Forge: Beginner level training session

Customizing Jira with Forge: Beginner level training session

Building a Rovo agent with Forge: A super simple quick intro to using Rovo agents with Forge.

Getting Help
If you run into any technical challenges and need a helping hand, join the Atlassian Developer Community. Be sure to use the tag codegeist-2026 on your questions so that it is easy for other participants to see them.

Atlassian Marketplace
If you’re interested in learning more about the Marketplace, including how to become a partner and the requirements to list and sell apps to Atlassian customers, here are some useful links:

Marketplace Overview

Distributing your Forge apps for testing

Listing Apps in the Marketplace
