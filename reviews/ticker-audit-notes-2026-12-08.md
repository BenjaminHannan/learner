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

## 2. Other design questions raised so far

- **The answer row comes before the state update** (suggested). Row 17 (ANS) sits before the output rows h18–h26, so this tick's answer can't use the memory being written this tick, only last tick's. Worth testing an order with the answer after the state rows.
- **Old state rows can't see this tick's tokens** (shown). This is fine as long as the output rows q1–q8, which see everything, do the updating. Opening the mask is not recommended: the conv layers only look back, and the pretrained weights never saw a non-causal mask.
- **Cost** (shown). 27 rows are processed per 8 new tokens with no cache, about 3× the work per token of a cached model.
- **Training on 4 bank slots and testing on 16** (untested). This may not transfer.
- **The gate starts nearly closed** (shown). With bias −2.5, g ≈ 0.08, so about 92% of the old state is kept per tick at the start. That is stable, but it may make the state slow to take in new information early in training.
- **The stand-in's sliding window is 16** (shown). In the CPU proxy, the late rows can't see the first rows through the sliding layer. The real model's window of 256 covers all 27 rows, so the proxy behaves slightly differently from the real model.
- **σ_emb is unclear.** The bank-read pooling divides by σ_emb. Check in the code what it is.

## 3. Sources
- [LFM3 Omni 2B (Hugging Face)](https://huggingface.co/LiquidAI/LFM3-Omni-2B)
- [Introducing LFM3 (Liquid AI blog)](https://www.liquid.ai/blog/lfm3)
- [LFM3 Omni 2B listing (gradually.ai)](https://www.gradually.ai/en/ai-models/lfm3-omni-2b/)
