# Describe a product

This guide is for the person who knows the business. You do not need code, a machine or an AI agent.

## 1. Start with one process

Create a project and choose **Describe a process**. BAAG asks one question at a time.

| Question                                    | A clinic answers                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------- |
| What do you want to describe?               | Cancel an appointment                                                              |
| What should it change for people?           | Patients cancel without calling, and others get the free time                      |
| When does it start and when is it finished? | The patient cannot come. The time is free and the patient knows it                 |
| What happens, step by step?                 | The patient asks to cancel. The clinic frees the time. The patient sees the answer |
| What can go wrong?                          | The visit starts in ten minutes. The clinic asks the patient to call               |
| Is there a rule that decides?               | Below 3 hours, ask to call. From 3 hours, cancel at once                           |
| Tell one real case                          | Anna cancels on Monday a visit on Friday. Friday 10:00 is free                     |

Leave an answer empty if you do not know it yet. Your answers stay in the open tab until you save. The last page shows the whole process before anything is saved.

## 2. Work through what is missing

**What is missing** lists gaps found by exact rules. Those that block a release come first. Each one opens the fix right there. A step without an actor offers the list of actors. A rule without an example at its boundary offers that value and asks what must happen.

A remark that does not block can be right as it is. Choose **It is right as it is** and write why. The owner reads the reason before approving.

An empty list means that the checks found nothing. It does not prove that the description is true. Read it with someone who does the work every day.

## 3. Write rules as tables

Open a rule and choose what decides.

- **Only the description** suits a rule that a person applies with judgement.
- **Ranges of one number** suits a limit in hours, money or pieces. Say what happens exactly at the limit.
- **Several facts together** suits a rule such as “a season pass and at least two hours”. List the facts, then the cases. BAAG names a combination without an answer or with two different answers. If your cases are a list where the first match counts, tick **The first matching case from the top decides**. BAAG then names a case that never decides, because earlier ones always answer first.

State a number in one place. If the text says two hours and the table says 180 minutes, BAAG points at it.

## 4. Mark what comes later

Tick **Planned** on an item that you describe now and build later. It stays in the specification, and nobody has to build it yet. If the item is already built, the next plan asks for its removal.

## 5. Try it, then ask for a decision

**Scenarios** lets you change a number or choose an action and see the outcome. **Build candidate** freezes the text for the owner. The report shows open remarks, explained ones, planned items and whether the release can be built automatically. Only an owner approves, in person.

If the version is large, the owner can read it by area in the report and mark what is done. A mark stays while the area does not change, also in the next candidate. It approves nothing. One approval covers the whole version. A prototype can show a single area or process.

BAAG describes itself the same way. Import [its history](../spec/approved/README.md#continue-the-baag-project) to look around in a complete specification.
