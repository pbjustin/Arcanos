/**
 * Mid-Layer Translator
 *
 * Post-processing layer that strips system/audit artifacts from AI output
 * and reshapes it into natural, human-facing language.
 *
 * Design guarantees:
 * - Does NOT add new information
 * - Does NOT fix wrong answers
 * - Does NOT reason
 * - Only removes system voice, preserves correctness, reshapes tone
 */

export type Intent = 'fact' | 'story' | 'advice' | 'code' | 'greeting' | 'default';

export interface SystemOutput {
  raw: string;
  metadata?: Record<string, unknown>;
}

// Words/phrases that, when found on a line, mark it as system junk (whole line removed)
const SYSTEM_LINE_INDICATORS: RegExp[] = [
  /transaction type/i,
  /included modules/i,
  /active session id/i,
  /clearance level/i,
  /initiated by.*(?:frontend cli|backend|daemon)/i,
  /session_boot/i,
  /logic_engine/i,
  /goals_processor/i,
  /audit_trace/i,
  /boot_snapshot/i,
  /pattern_\d{5,}/i,
  /memory_shell_\d/i,
  /audit.?safe/i,
  /kernel rule set/i,
  /resilience patch/i,
  /fallback handler/i,
  /rollback handler/i,
  /session lock fallback/i,
  /logic dispatch/i,
  /goal articulation/i,
  /routing stages/i,
  /reasoning path/i,
  /compliance status/i,
  /security measures applied/i,
  /all systems\s*✅/i,
  /integrity is a system/i,
  /auditable final response/i,
  /audited,?\s*finalized response/i,
  /memory patterns and reinforced/i,
  /system integrity checks/i,
  /modular memory system/i,
  /persisted via/i,
  /verified via/i,
  /interpreted and enforced/i,
  /log entry:\s*\d/i,
  /🧠v\d/,
];

const SOURCE_VERIFICATION_INDICATOR = /source verification/i;
const PUBLIC_VERIFICATION_LIMIT =
  /^(?:[-*]\s+)?(?:source verification\s*:|\*\*source verification(?:\s*:\*\*|\*\*\s*:))\s*(?:\*\*)?(?:no independent verification was performed|independent verification was not performed)[.!]?(?:\*\*)?$/iu;

// Lines matching these patterns are decorative/structural system artifacts
const STRUCTURAL_LINE_PATTERNS: RegExp[] = [
  /^[═─━\-]{3,}\s*$/,           // decorative borders
  /^---\s*$/,                     // horizontal rules
  /^#{1,3}\s*[🧠📋🔍📊🎯🛡️⚡✅❌🔒]/,  // emoji-headed sections
  /^[🧠📋🔍📊🎯🛡️⚡✅❌🔒]\s+[A-Z]/,   // emoji-led labels
  /^>\s*".*🧠/,                   // quoted system mottos
];

// Section headers after which everything is system content
const SYSTEM_TAIL_MARKERS = [
  '### 🛡️ Audit Summary',
  '### Audit Summary',
  '🛡️ Audit Summary',
  '📊 COMPLIANCE STATUS',
  '🎯 STRUCTURED RECOMMENDATIONS',
];

// Section headers that precede human content
const HUMAN_CONTENT_MARKERS = [
  '### 🧠 Answer',
  '### Answer',
  '### 📖 Narrative Output',
  '### Narrative Output',
];

// A removable introduction names the format, with its delimiter on the same line.
// Other words, even all-lowercase words, may be a title or a recommendation.
const LEAD_END = String.raw`[ \t]*(?::(?=\s)|—|[ \t][-–](?=\s))[ \t]*`;
const PREAMBLE_PATTERNS: RegExp[] = [
  /^understood(?:[.!]|[ \t]*[,;:—–-])(?=\s|$)[ \t]*/i,
  new RegExp(String.raw`^[Hh]ere is (?:your|the|my) (?:(?:one-sentence |\d{1,2}:\d{2} )?reminder|plan|suggestion|list|shortlist|answer|summary)` + LEAD_END, 'u'),
];
const BASED_ON_PREAMBLE = new RegExp('^[Bb]ased on (?:the|your) (?:(?:supplied|provided) )?(?:report|numbers|data)' + LEAD_END, 'u');
// Literal phrases can contain words that the prose formatter would contract or remove.
const LITERAL_CONTENT = /^[ \t]*(?:`{3,}|~{3,})|["“][^"”\n]+["”]|(?:^|[\s(])['‘][^'’\n]+['’]|`[^`\n]+`|(\*{1,2}|_{1,2})[^\n*_]+\1/mu;
const LIST_LABEL = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+[^:\r\n]+:[ \t]/mu;

// Marker offsets must still point into the original text. A heading in a code sample is literal.
function proseForMarkers(text: string): string {
  return text.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*\r?$/gmu, block => ' '.repeat(block.length));
}

// Intent detection keywords
const INTENT_KEYWORDS: Record<Intent, RegExp[]> = {
  // Only a message that is nothing but a greeting. A request after "Hi" is a request.
  greeting: [
    /^(?:hi|hello|hey|sup|yo|what['’]?s up|howdy|good (?:morning|afternoon|evening))(?:[ \t,]+(?:there|arcanos))?[\s\p{P}\p{S}]{0,20}$/iu,
  ],
  fact: [
    /\b(what is|who is|when did|where is|how many|how much|define|what are)\b/i,
  ],
  code: [
    /\b(code|function|class|script|debug|error|bug|compile|import|export|npm|pip|git)\b/i,
    /```/,
  ],
  story: [
    /\b(tell me about|explain|describe|walk me through|story|history of)\b/i,
  ],
  advice: [
    /\b(should i|how do i|how can i|best way to|recommend|suggest|help me|tips)\b/i,
  ],
  default: [],
};

/**
 * Mid-layer responsible for translating
 * system/audit-heavy AI output into human-facing language.
 */
export class MidLayerTranslator {
  /**
   * Entry point — translate system output to human-facing text.
   */
  static translate(output: SystemOutput, intent?: Intent, { preserveCoreResponse = false } = {}): string {
    const resolvedIntent = intent ?? this.detectIntent(output.raw);
    const preserveAttribution = preserveCoreResponse || output.raw.split('\n').some(line => PUBLIC_VERIFICATION_LIMIT.test(line.trim()));
    let text = this.stripSystemContent(output.raw, preserveAttribution);
    // An answer that is only a lead, such as "Understood.", is still the answer.
    text = this.stripPreamble(text, preserveAttribution) || text;

    // Step 5: If stripping removed everything, the output was pure system junk.
    // Return a natural fallback rather than an empty string.
    if (!text.trim()) {
      return this.getFallbackForIntent(resolvedIntent);
    }

    // Keep literal wording and code intact even when the user's intent was prose.
    if (preserveCoreResponse || resolvedIntent === 'code' || LITERAL_CONTENT.test(text) || LIST_LABEL.test(text)) return text;

    // Step 6: Humanize contractions
    text = this.humanize(text);

    // Step 7: Shape by intent
    return this.finalize(text, resolvedIntent);
  }

  /** Inspect internal artifacts without applying preamble or presentation edits. */
  static hasCoreSystemArtifacts(text: string): boolean {
    return this.stripSystemContent(text, true) !== text.trim();
  }

  private static stripSystemContent(text: string, preserveCoreResponse: boolean): string {
    return this.removeSystemLines(this.cutSystemTail(this.extractHumanContent(text)), preserveCoreResponse);
  }

  /**
   * When the AI produced only system artifacts with no human content,
   * return a natural fallback based on intent.
   */
  private static getFallbackForIntent(intent: Intent): string {
    switch (intent) {
      case 'greeting':
        return "Hey! What's on your mind?";
      case 'fact':
        return "I'm not sure about that one. Could you give me a bit more context?";
      case 'code':
        return "I'd be happy to help with that. Could you share more details about what you're working on?";
      case 'advice':
        return "Good question! Can you tell me a bit more so I can give you a useful answer?";
      case 'story':
        return "That's an interesting topic. What specifically would you like to know?";
      default:
        return "Hey, I'm here! What can I help you with?";
    }
  }

  /**
   * Detect intent from text.
   */
  static detectIntent(text: string): Intent {
    const normalized = text.trim();
    const intentOrder: Intent[] = ['greeting', 'code', 'fact', 'story', 'advice'];
    for (const intent of intentOrder) {
      for (const pattern of INTENT_KEYWORDS[intent]) {
        if (pattern.test(normalized)) {
          return intent;
        }
      }
    }
    return 'default';
  }

  /**
   * Detect intent from the user's original message (before AI processing).
   */
  static detectIntentFromUserMessage(userMessage: string): Intent {
    return this.detectIntent(userMessage);
  }

  /**
   * If known human-content markers exist, take content after them.
   */
  private static extractHumanContent(raw: string): string {
    const prose = proseForMarkers(raw);
    for (const marker of HUMAN_CONTENT_MARKERS) {
      const idx = prose.indexOf(marker);
      if (idx !== -1) {
        return raw.substring(idx + marker.length).trim();
      }
    }
    return raw;
  }

  /**
   * Cut everything after system tail markers (audit summaries, compliance blocks).
   */
  private static cutSystemTail(text: string): string {
    const prose = proseForMarkers(text);
    let result = text;
    for (const marker of SYSTEM_TAIL_MARKERS) {
      const idx = prose.indexOf(marker);
      if (idx !== -1) {
        result = result.substring(0, idx);
      }
    }
    return result.trim();
  }

  /**
   * Line-by-line filtering: remove lines that contain system indicators
   * or match structural patterns. Preserves code blocks untouched.
   */
  private static removeSystemLines(text: string, preserveCoreResponse: boolean): string {
    const lines = text.split('\n');
    const kept: string[] = [];
    let fence: string | undefined;

    for (const line of lines) {
      // Preserve code blocks entirely
      const delimiter = line.trimStart().match(/^(?:`{3,}|~{3,})/u)?.[0];
      if (fence || delimiter) {
        if (!fence) fence = delimiter;
        else if (delimiter?.startsWith(fence) && delimiter === line.trim()) fence = undefined;
        kept.push(line);
        continue;
      }

      // Check if this line is a system artifact
      const trimmed = line.trim();
      if (!trimmed) {
        kept.push(line);
        continue;
      }

      // Check structural patterns
      if (STRUCTURAL_LINE_PATTERNS.some(p => p.test(trimmed))) {
        continue; // skip this line
      }

      // Check system indicator words
      if (SYSTEM_LINE_INDICATORS.some(p => p.test(trimmed))
        || (SOURCE_VERIFICATION_INDICATOR.test(trimmed)
          && !(preserveCoreResponse && PUBLIC_VERIFICATION_LIMIT.test(trimmed)))) {
        continue; // skip this line
      }

      kept.push(line);
    }

    return kept.join('\n').trim();
  }

  /**
   * Remove AI preamble phrases like "Understood. Here is your..."
   */
  private static stripPreamble(text: string, preserveCoreResponse: boolean): string {
    let result = text;
    for (const pattern of PREAMBLE_PATTERNS) {
      result = result.replace(pattern, '');
    }
    // In Core this lead attributes supplied evidence. A later delimiter can follow the fact itself.
    if (!preserveCoreResponse) result = result.replace(BASED_ON_PREAMBLE, '');
    return result.trim();
  }

  /**
   * Humanize contractions for a more natural tone.
   */
  private static humanize(text: string): string {
    return text
      .replace(/\bIt is\b/g, "It's")
      .replace(/\bit is\b/g, "it's")
      .replace(/\bDo not\b/g, "Don't")
      .replace(/\bdo not\b/g, "don't")
      .replace(/\bCannot\b/g, "Can't")
      .replace(/\bcannot\b/g, "can't")
      .replace(/\bWill not\b/g, "Won't")
      .replace(/\bwill not\b/g, "won't")
      .replace(/\bI am\b/g, "I'm")
      .replace(/\bYou are\b/g, "You're")
      .replace(/\byou are\b/g, "you're")
      .replace(/\bThey are\b/g, "They're")
      .replace(/\bthey are\b/g, "they're")
      // Remove a filler with its punctuation, and only where its sentence goes on.
      .replace(
        /^certainly!\s+|\b(?:certainly|it is important to note that|in conclusion|as an ai|as a language model)\b,?(?=[^.!?\n\p{L}\p{N}]*[\p{L}\p{N}])/gimu,
        ''
      )
      // Close gaps within prose, preserving Markdown indentation and hard breaks.
      .replace(/(?<=\S)[^\S\r\n]{2,}(?=\S)/g, ' ')
      .trim();
  }

  /**
   * Final shaping based on intent.
   */
  private static finalize(text: string, intent: Intent): string {
    if (!text) return '';

    if (intent === 'code') {
      return text; // preserve formatting exactly
    }

    if (intent === 'greeting') {
      const sentences = text.match(/[^.!?]+[.!?]+/g);
      if (sentences && sentences.length > 3) {
        return this.capitalize(sentences.slice(0, 2).join('').trim());
      }
    }

    return this.capitalize(text);
  }

  private static capitalize(text: string): string {
    // A short title or an initial label can be deliberately lowercase.
    if (!text || /^[^.!?\r\n]+(?::\s|\r?\n|$)/u.test(text)) return text;
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
}
