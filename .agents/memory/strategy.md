---
name: DPO+Aroon trading strategy
description: Current auto-trading strategy for Crash/Boom synthetic indices
---

## Strategy
- **BOOM → BUY (MULTUP)**: DPO(250) cross_up (negative→positive) AND Aroon(200) Up > Down AND HV < 0.5
- **CRASH → SELL (MULTDOWN)**: DPO(250) cross_down (positive→negative) AND Aroon(200) Down > Up AND HV < 0.5

## Key constants
- `DPO_PERIOD = 250`, shift = 126 (= period//2+1), needs 376+ bars
- `AROON_PERIOD = 200`, needs 201+ bars
- `HV_PERIOD = 76` (ATR-based), annualise with `√(365×24×60) ≈ 725`
- `HV_THRESHOLD = 0.5`, `ANALYSIS_CANDLES = 500`, `COOLDOWN = 300s`
- WS trade retries: 3 attempts, exponential back-off, `ping_interval=None`

## API response shape
- `dpo`: `{value, cross_up, cross_down, values[100]}`
- `aroon`: `{up, down, up_gt_down, down_gt_up, up_values[100], down_values[100]}`
- `hv`: `{value, below_threshold}`
