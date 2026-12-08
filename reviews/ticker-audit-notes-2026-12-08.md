# Audit notes: one tick of the TickingMind design (2026-12-08)

Ben's notes from walking through the diagram "One tick of the lab's design"
(`research/omni_ticking_lab/ticker.py`). These are for the session improving the design.

**Caveat:** `ticker.py` is not in this repo checkout, so every point below comes
from the diagram, not the code. Check each one against the code before acting on it.

Labels: **shown** = stated in the diagram · **suggested** = reasoning, not measured · **untested** = needs an experiment.

---

## 1. Memory and input limits

### 1a. The memory is small compared with what Omni normally sees
- **Shown:** only the state (8 × H) and the bank (4 slots in training, 16 in testing) cross ticks. There is no KV or conv cache.
- **Shown (third-party listing, not confirmed on Liquid's card):** LFM3-Omni-2B normally has a context of about 32K tokens.
- **Suggested:** everything the model knows about the past must fit in 8 rows plus a few slots. Long or detailed inputs may get squeezed out. This, not the 8 tokens per tick, is probably the main bottleneck.
- **Untested:** how much information the state and bank can actually hold and recall after N ticks.

### 1b. 8 tokens per tick
- **Shown:** L = 8 sense tokens per tick, the last being the ANS slot, so only 7 new input tokens.
- **Suggested:** this is fine if understanding builds up across ticks, but it caps how fast input can arrive. Any input denser than text will come in very slowly.
- **Untested:** whether more tokens per tick helps.
  - Proposed test: run the same task at 8, 16 and 32 tokens per tick, with state and bank sizes unchanged. Fix the pass mark before running.
  - If accuracy barely moves, the limit is the memory.
  - If it rises clearly, 8 is too few.

### 1c. No audio or vision path
- **Shown:** the senses are embedded with the backbone's word table, so they are text tokens only.
- **Shown (Liquid AI pages):** Omni has its own audio encoder and vision encoder, each feeding the 1.7B backbone through a connector.
- **Suggested:** the design reuses only Omni's text core. Audio and video would arrive as many tokens per second or per frame, and they would then have to fit through 7 tokens per tick and 8 state rows.
- **Untested:** whether the ticking design works at all with audio or vision input.
- **Open question:** Omni's exact audio and vision token rates were not found. The model's processor config on Hugging Face should have them.

### 1d. Adding senses (requirement: the design must take audio and video)
How encoders work in general. This is the usual approach, not yet checked against Omni's code:
- An **image or video frame** is cut into small patches, and the vision encoder turns each patch into a row.
- **Audio** is cut into short time slices, and each slice becomes a row.
- A **connector** resizes those rows to H, so they sit in the line like word rows and attention treats them the same way.

The natural plan (suggested):
- Each tick takes the audio and frames that arrived since the last tick.
- It encodes them into rows and adds them to the line of rows.

The problem is size:
- Even a fraction of a second of audio plus one frame could become dozens to hundreds of rows. Today's design takes 7 new tokens per tick.
- Every extra row is processed again every tick, because there is no cache.

Options to compare (all untested):
1. **Bigger ticks.** Allow many more sense rows per tick. This is simple, but the cost grows with every row.
2. **Compress first.** A few learned summary rows attend over the raw sense rows, and only those summary rows enter the backbone line. This is like the bank read, but for senses.
3. **Separate rates.** Give audio and video their own row budgets and tick at a fixed real-time rate, for example N ticks per second.

Decisions needed:
- the tick rate in real time
- the row budget per sense per tick
- where the sense rows sit in the line (before the state rows or after them, which decides what the state rows can see)
- whether raw sense rows can also be written to the bank

### 1e. The output is one token per tick
- **Shown:** the answer is a single set of logits from row 17. That is one text token per tick.
- **Suggested:** output speed is tied to the tick rate. At 2 ticks per second, the model says at most 2 tokens per second. Omni can also produce speech, but this design has no audio output path.
- **Decided (Ben, 2026-12-08):** one token (one word) per tick is fine for now. No speech output path is needed yet.
- **Consequence:** speaking speed equals tick rate, so timing a tick (to-do 3) matters even more.

### 1f. Size sweeps, to run once a working version exists (Ben's request)
Ben wants to try many sizes, not just the defaults. Run **one dial at a time** and keep the others at their defaults.

| Dial | Default | Try | What it costs |
|---|---|---|---|
| State rows K | 8 | 4, 8, 16, 32, 64 | 2 rows per step of K (K old-state rows in, K output rows) |
| Bank reads M | 2 | 1, 2, 4, 8 | 1 row per read, plus one more 32-d query |
| Tokens per tick L | 8 | 8, 16, 32 | 1 row per token |
| Bank slots N | 4 train / 16 test | 4, 16, 64 | No extra rows, only bank-search cost |

- **Rows per tick:** M + K + L + K + 1. Today that is 2 + 8 + 8 + 8 + 1 = 27. With K = 32 and M = 8 it would be 8 + 32 + 8 + 32 + 1 = 81, about 3× the cost per tick.
- **What to record for each setting:** task accuracy, recall of a fact after 10 / 100 / 1000 ticks, and time per tick.
- **Pass mark:** write it down before running. Suggested form: "a bigger setting wins only if it beats the default by more than the seed-to-seed spread on at least 3 seeds."
- **What would prove "bigger is better" wrong:** accuracy flat or falling as K or M grows.

Why only 2 bank reads? (suggested, not measured)
- With only 4 bank slots in training, 2 reads can already cover half the bank. More reads would often blend the same pages again.
- Each read is a blend of pages, not one exact page, so extra reads tend to copy each other unless training pushes them apart.
- Reads are cheap: 1 row each. With 16+ slots at test time, more reads may well help. This is worth testing, not assuming.

### 1g. Ben's idea: choosing what to do each tick (say a word, act, or stay quiet and keep thinking)
**The idea (Ben, 2026-12-08):** each tick the model picks one of three things:
1. say a word;
2. take an action;
3. say "nothing". "Nothing" means no output this tick: the model keeps updating its state and thinks for another tick.

It could also have **more than one write row**, so it can save more than one note per tick.

**What it would change (suggested):**
- **A "nothing" choice.** Add one extra entry, a "stay quiet" token, to the answer scores from row 17. Picking it means the model outputs nothing this tick. The state and bank still update as normal, so the extra tick works as thinking time.
- **Actions.** Add an action head: a small learned table that scores a fixed list of actions, read from a row just like the answer. Either "say a word" and "do an action" share one choice, or a separate first choice picks between word, action and nothing.
- **Thinking ticks still take input.** In real time, audio and video keep arriving while the model thinks. A thinking tick should still read the new senses. If no new input arrives, it runs with empty sense rows.
- **Multiple write rows.** W write rows means up to W bank writes per tick, at 1 extra row each. Two writes could pick the same lowest-importance slot, so apply them in order and recompute the lowest slot each time.

**Known risks (suggested):**
- **Never or always speaks.** Without a small cost for staying quiet, training may teach it to stay silent forever or to never pause. A per-tick cost or a limit on thinking ticks is needed.
- **Labels.** Training data usually has a word for every step. It is not obvious what the correct answer is when "nothing" is right, so the training task needs to define it.

**Related published work** (titles from memory; check before citing):
- Graves 2016, *Adaptive Computation Time for RNNs* (arXiv 1603.08983): the model learns how many extra steps to think.
- Banino et al. 2021, *PonderNet* (arXiv 2107.05407).
- Goyal et al. 2023, *Think before you speak: training language models with pause tokens* (arXiv 2310.02226): extra "pause" tokens give the model thinking time before it answers.

**Tests (untested):**
1. On a task that needs multi-step reasoning, compare the same model with and without the "nothing" option.
   - **Pass mark:** accuracy up by more than the seed spread on 3 seeds, at a stated average number of thinking ticks.
   - **Proves it wrong:** no accuracy gain, or the model learns to never use "nothing".
2. Write rows: compare 1 vs 2 vs 4, judged by recall of facts that arrive several per tick.

### 1h. Sleep is missing from the tick diagram
- **Shown:** the diagram has no weight changes while the model is awake. The backbone uses "same weights as plain LM mode". The only things that change between ticks are the state and the bank.
- **Ben's intent:** the model should change through **sleep**, meaning offline weight updates between awake periods. This repo has done earlier sleep work: exp 42 found old skills stayed within 0.02 with old-skill replay plus a gate (see `design/v3/30-modes/41-shared-subspace-sleep-review-fable.md`).
- **Decisions needed:**
  1. **What sleep trains.** Only the interface, or the backbone too (for example a small low-rank update)?
  2. **What it replays.** The awake tick log, the bank contents, or both? Old-skill replay must be kept.
  3. **What happens to the bank after sleep.** Are consolidated notes cleared or lowered in importance, so the bank frees up?
  4. **The safety gate.** Held-out checks come from the awake log, never from the test sets (rule from review 41).
- **Untested:** whether sleep moves facts from the bank into the weights well enough that they are recalled with the bank empty.
  - **Pass mark:** decide before running.
  - **Proves it wrong:** recall with an empty bank after sleep is no better than before sleep.

### 1i. Several answer slots, one per category (from the voice call)
- **Idea (Ben):** have more than one answer slot (A), each for a different **category**. For example, A_word picks the next word and A_action picks an action.
  - Each slot scores against its own table (the word table, or an action list).
  - Each slot can choose "nothing".
- **Make it elastic:** set a maximum number of A slots. Unused slots say "nothing", so the model uses as many as it needs.
- **Why one slot per category, not several word slots (suggested):** all A rows are decided in the same pass, so a second word slot can't see the first one's final word. It only sees a still-undecided row, which can give mixes like "New" + "Angeles". Slots for different categories depend on each other much less.
- **Small risk:** the word and the action disagree ("I'll open it" while choosing a different action). Check it once a version runs; this is not expected to be a real problem.
- **Open question:** should A sit after the q rows? (to-do 7)

### 1j. Long runs: staying coherent, and learning which tick went wrong (from the voice call)
- **Risk (untested):** training covers only short runs of ticks, so after thousands of ticks the state may drift into patterns the model has never seen and become incoherent.
  - **Test:** check coherence and fact recall at 1k and 10k ticks.
  - **Proves the design unstable:** quality falls off with run length.
- **Training over long runs (suggested):** carry the state forward between training chunks, but trace errors back only a short way (truncated backprop). Tracing errors back through thousands of ticks costs too much memory, and the learning signal fades or blows up.
- **The blame problem:** a mistake can show up at tick 500 even though the real cause was at tick 10 (the name was never saved). Fixing only tick 500 doesn't teach the model what to save.
- **Cheap fixes (suggested):**
  1. **Planted-fact training tasks.** The task marks which tick holds the important fact, so that tick can be trained directly to save it. This only works where the facts are planted.
  2. **Ben's idea: automatic tagging plus sleep.** While awake, the model tags ticks automatically, for example surprising ticks or ticks that wrote a high-importance bank note. During **sleep** it replays and trains on the tagged ticks, with no long trace-back needed.
     - **Risk:** anything the model failed to tag is never fixed.
     - **Test:** compare recall after sleep with tagged replay vs random replay. (Note: in exp 42, surprise-ranked replay was slightly worse than plain replay, so test tagging rules other than surprise.)

## 2. Other design questions raised so far

- **The answer row comes before the state update** (suggested). Row 17 (ANS) sits before the output rows h18–h26, so this tick's answer can't use the memory being written this tick, only last tick's. Worth testing an order with the answer after the state rows.
- **Old state rows can't see this tick's tokens** (shown). This is fine as long as the output rows q1–q8, which see everything, do the updating. Opening the mask is not recommended: the conv layers only look back, and the pretrained weights never saw a non-causal mask.
- **Cost** (shown). 27 rows are processed per 8 new tokens with no cache, about 3× the work per token of a cached model.
- **Training on 4 bank slots and testing on 16** (untested). This may not transfer.
- **The gate starts nearly closed** (shown). With bias −2.5, g ≈ 0.08, so about 92% of the old state is kept per tick at the start. That is stable, but it may make the state slow to take in new information early in training.
- **The stand-in's sliding window is 16** (shown). In the CPU proxy, the late rows can't see the first rows through the sliding layer. The real model's window of 256 covers all 27 rows, so the proxy behaves slightly differently from the real model.
- **σ_emb is unclear.** The bank-read pooling divides by σ_emb. Check in the code what it is.

## 3. To-do list (in rough order)
1. **Get `ticker.py`** and check every note above against it, especially σ_emb, the row order and the gate start values.
2. **Find Omni's real sense token rates.** Look up rows per image or frame and per second of audio in the model's processor config on Hugging Face.
3. **Set the real-time budget.** Measure how long one tick takes on the target hardware with 27 rows, then with 27 + K sense rows. This sets the tick rate, and with it the output speed.
4. **Choose a sense design** from the options in 1d. Prototype the "compress first" option on the CPU proxy before scaling up.
5. **Memory capacity test.** How much can the state plus the bank recall after N ticks, as N grows?
6. **Size sweeps** (see 1f): state rows K, bank reads M, tokens per tick L and bank slots N, one at a time, once a working version exists.
7. **Answer-order test.** Compare the answer row before and after the state rows.
8. **Bank transfer test.** Train with 4 slots, test with 16. Compare with training at 16.
9. ~~**Output path.**~~ Decided: one text token per tick is enough for now (see 1e).
10. **Say / act / stay quiet** (see 1g). Add the "nothing" option and the action head, and test multiple write rows.
11. **Add sleep to the tick design** (see 1h).
12. **Training data for senses.** What audio and video tasks will teach the state and bank to keep the right things?
13. **Category answer slots** (see 1i). Add A_word and A_action, with an elastic maximum.
14. **Long-run tests** (see 1j). Check coherence at 1k and 10k ticks, and compare tagged replay with random replay during sleep.

For each test, fix the pass mark and the result that would prove the idea wrong before running it.

## 4. Sources
- [LFM3 Omni 2B (Hugging Face)](https://huggingface.co/LiquidAI/LFM3-Omni-2B)
- [Introducing LFM3 (Liquid AI blog)](https://www.liquid.ai/blog/lfm3)
- [LFM3 Omni 2B listing (gradually.ai)](https://www.gradually.ai/en/ai-models/lfm3-omni-2b/)
