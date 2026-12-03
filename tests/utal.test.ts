import { buildReasoningConfig, detectTier } from "../src/core/logic/trinityTier.js";

describe("Unified Tier Authority (UTAL) - via TrinityTier", () => {
  const originalReasoningModel = process.env.TRINITY_PRIMARY_REASONING_MODEL;
  afterEach(() => {
    if (originalReasoningModel === undefined) delete process.env.TRINITY_PRIMARY_REASONING_MODEL;
    else process.env.TRINITY_PRIMARY_REASONING_MODEL = originalReasoningModel;
  });

  it("should classify simple prompts as simple", () => {
    const tier = detectTier("How are you today?");
    expect(tier).toBe("simple");
  });

  it("should classify prompts with one critical keyword as complex", () => {
    // Upstream logic requires hitCount >= 1 for complex (or length > 300)
    const tier = detectTier("Tell me about the architecture.");
    expect(tier).toBe("complex");
  });

  it("should classify prompts with two or more critical keywords as critical", () => {
    // Upstream logic requires hitCount >= 2 AND length >= 500 for critical.
    // Let's test the hitCount part. 
    // Wait, upstream logic: if (normalized.length >= CRITICAL_LEN && hitCount >= 2) return 'critical';
    // So we need length too.
    const longPrompt = "Audit the security of this architecture. ".repeat(20);
    const tier = detectTier(longPrompt);
    expect(tier).toBe("critical");
  });

  it("should detect extra UTAL keywords like infrastructure and concurrency", () => {
    const tier = detectTier("Tell me about the infrastructure.");
    expect(tier).toBe("complex");
    
    const tier2 = detectTier("Explain concurrency.");
    expect(tier2).toBe("complex");
  });

  it.each([
    'Trace the race condition between lease renewal and worker cancellation.',
    'Trace the lock order inversion between these two transactions and explain the deadlock.',
    'Compare snapshot isolation and serializable isolation for write skew.',
  ])('classifies concise concurrency analysis as complex: %s', prompt => {
    expect(prompt.length).toBeLessThan(300);
    process.env.TRINITY_PRIMARY_REASONING_MODEL = 'gpt-6.1-sol';
    expect(detectTier(prompt)).toBe('simple');
    process.env.TRINITY_PRIMARY_REASONING_MODEL = 'gpt-6.2-sol';
    expect(detectTier(prompt)).toBe('complex');
  });

  it('keeps the critical threshold unchanged for longer concurrency prompts', () => {
    process.env.TRINITY_PRIMARY_REASONING_MODEL = 'gpt-6.2-sol';
    const prompt = 'Audit the race condition between lease renewal and worker cancellation. '.repeat(10);
    expect(prompt.length).toBeGreaterThan(500);
    expect(detectTier(prompt)).toBe('complex');
  });

  it('keeps a straightforward question about the game Deadlock simple', () => {
    process.env.TRINITY_PRIMARY_REASONING_MODEL = 'gpt-6.2-sol';
    expect(detectTier('How do I start playing Deadlock?')).toBe('simple');
  });

  it.each([
    ['simple', 'none'],
    ['complex', 'low'],
    ['critical', 'medium']
  ] as const)('maps %s tier to %s reasoning effort', (tier, effort) => {
    expect(buildReasoningConfig(tier)).toEqual({ effort });
  });
});
