# A bed's watering is one number from 0 to 1

Status: resolved
Type: task
GitHub: https://github.com/example/garden/issues/591

Part of #589 · 🤖 AFK · ~1.5 h

## Question

Each bed has three watering settings today (dry, normal, wet), written by hand on the schedule. Make it one number from 0 to 1 per bed, so the schedule can scale every bed's water with one dial in a heat wave.

- The schedule `schedule/watering.csv` has a column per setting today.
- The tap timer reads minutes, not settings.

## Done when

- Every bed has one number, and the schedule turns it into minutes.
- A heat wave raises every bed's number at once.

## Answer

- **One column, `water`, from 0 to 1.** The old three settings map to 0.2, 0.5 and 0.8.
- **Minutes = 5 + 25 × water**, so a dry bed gets 10 minutes and a wet one 25.
- Not verified: the far beds on the slope may need more; #594 measures them.
