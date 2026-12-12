export const MAX_ANSWER_CHARS = 64_000;
export const DAEMON_LONG_MARKER = 'ARCANOS-DAEMON-END-MARKER-1618';
export const DAEMON_LONG_HEADINGS = ['Aperture', 'Shutter Speed', 'ISO', 'Balancing Exposure', 'Creative Trade-offs'] as const;

export function countDaemonLongSections(answer: string): number {
  const lines = new Set(answer.split(/\r?\n/u).map(line => line.trim()));
  return DAEMON_LONG_HEADINGS.filter(heading => lines.has('## ' + heading)).length;
}

export function hasDaemonLongFinalMarker(answer: string): boolean {
  const lines = answer.split(/\r?\n/u);
  while (lines.at(-1) === '') lines.pop();
  return lines.at(-1) === DAEMON_LONG_MARKER;
}

const SHORT_SHUTTER_TIME = String.raw`(?:fast(?:er)? shutters?(?: speeds?)?|(?:short(?:er)?|brief(?:er)?) (?:exposures?(?: times?)?|shutter times?)|shutter (?:opens?|stays open|is open) for (?:less time|a shorter time))`;
const LONG_SHUTTER_TIME = String.raw`(?:slow(?:er)? shutters?(?: speeds?)?|(?:long(?:er)?|extended) (?:exposures?(?: times?)?|shutter times?)|shutter (?:opens?|stays open|is open) for (?:more time|a longer time))`;
const MOTION_MODIFIER = '(?:moving|running|falling|jumping|flying|spinning)';
const MOVING_SUBJECT_NOUN = '(?:runners?|cyclists?|athletes?|raindrops?)';
const MOVING_SUBJECT = String.raw`(?:motion|movement|action|${MOVING_SUBJECT_NOUN}|${MOTION_MODIFIER} [\p{L}-]+)`;
const SHARP = String.raw`(?:sharp(?:er|ly)?|crisp(?:er)?|frozen)`;
const SHARP_MOVING_SUBJECT = [
  String.raw`freez(?:e[sd]?|ing) (?:(?:an?|the) )?${MOVING_SUBJECT}`,
  String.raw`${MOVING_SUBJECT} (?:looks?|appears?|stays?|remains?|is|are) ${SHARP}`,
  String.raw`(?:keeps?|renders?|captures?|makes?) (?:(?:an?|the) )?${MOVING_SUBJECT} (?:look(?:ing)? )?${SHARP}`
].join('|');
const FROZEN_MOTION = [
  SHARP_MOVING_SUBJECT, 'stops? (?:the )?(?:motion|movement|action)',
  '(?:reduces?|limits?|prevents?|minimi[sz]es?|less) (?:visible )?motion blur'
].join('|');
const BLURRED_MOVING_SUBJECT = [
  String.raw`(?:creates?|produces?|increases?|records?|shows?|leaves?|adds?) (?:visible )?blur (?:behind|around|from|across) (?:(?:an?|the) )?${MOVING_SUBJECT}`,
  String.raw`(?:blurs?|smears?|streaks?) (?:(?:an?|the) )?${MOVING_SUBJECT}`,
  String.raw`${MOVING_SUBJECT} (?:blurs|smears|streaks|can (?:blur|smear|streak)|becomes? a (?:visible )?blur|(?:looks?|appears?|is|are) (?:blurred|blurry|streaked|less (?:sharp|crisp))|(?:creates?|produces?|leaves?) (?:an? )?(?:visible )?(?:motion blur|streaks?|trails?))`
].join('|');
const BLURRED_MOTION = [
  String.raw`(?:creates?|produces?|increases?|records?|shows?|leaves?|adds?|more) (?!no\b|less\b|reduced\b)[^.!?]{0,35}\b(?:motion blur|streaks?|trails?)`,
  BLURRED_MOVING_SUBJECT
].join('|');
const SHUTTER_MOTION_EXPLANATION = /\bshutter(?: speeds?)?\b[^.!?]{0,28}\b(?:controls?|changes?|determines?|affects?|governs?)\s+(?:how (?:motion|movement|moving subjects) (?:is rendered|is recorded|looks|appears)|whether (?:motion|movement|(?:an? |the )?moving [\p{L}-]+) (?:is|are|appears?|looks?) (?:sharp|frozen|blurred|streaked)|motion (?:rendering|blur))\b/iu;
const TIMED_SHUTTER_EXAMPLE = /\b(?:at|with) (?:a shutter speed of |an exposure of )?(\d{1,4}(?:·\d{1,6})?)(?:\/([1-9]\d{0,5}))?\s*(?:seconds?|s)\b/iu;
const TIMED_MOVING_SUBJECT = new RegExp(String.raw`\b(?:${MOTION_MODIFIER} ([\p{L}-]+)|(${MOVING_SUBJECT_NOUN}))\b`, 'iu');
const TIMED_SUBJECT_REFERENCE = /\b(?:the (?:same )?|that )([\p{L}-]+)\b/giu;
const SHUTTER_CONTRAST = new RegExp(
  String.raw`,?\s+(?:and|but|while|whereas)\s+(?=(?:with )?(?:(?:an?|the) )?(?:${SHORT_SHUTTER_TIME}|${LONG_SHUTTER_TIME})\b)`, 'iu'
);
const QUALIFIED_MOTION_EXAMPLE = /\b(?:when|if|by|while|with) (?:you )?(?:pan(?:s|ning)?\b|(?:us(?:e|ing) )?(?:(?:an?|the) )?flash\b)/iu;

function shutterMotionRelation(setting: string, effect: string): RegExp {
  // Keep the timing and the observed effect in one clause, including effect-first explanations.
  return new RegExp(String.raw`\b${setting}\b[^.!?]{0,95}\b(?:${effect})\b|\b(?:${effect})\b[^.!?]{0,30}\b(?:with|at|when|using|by)\b[^.!?]{0,25}\b${setting}\b`, 'iu');
}

const SHORT_EXPOSURE_FREEZES = shutterMotionRelation(SHORT_SHUTTER_TIME, FROZEN_MOTION);
const LONG_EXPOSURE_BLURS = shutterMotionRelation(LONG_SHUTTER_TIME, BLURRED_MOTION);
const SHORT_EXPOSURE_BLURS = shutterMotionRelation(SHORT_SHUTTER_TIME, BLURRED_MOTION);
const LONG_EXPOSURE_FREEZES = shutterMotionRelation(LONG_SHUTTER_TIME, FROZEN_MOTION);
const SHUTTER_CONTRADICTIONS = [
  SHORT_EXPOSURE_BLURS,
  /\b(?:(?:faster|fast) shutter|shorter exposure)\b[^.!?]{0,60}\b(?:lengthens|extends|longer exposure)\b/iu,
  /\b(?:(?:slower|slow) shutter|longer exposure)\b[^.!?]{0,60}\b(?:shortens|shorter exposure)\b/iu
];
const SHARP_EXAMPLE = new RegExp(String.raw`\b(?:${SHARP_MOVING_SUBJECT})\b`, 'giu');
const BLURRED_EXAMPLE = new RegExp(String.raw`\b(?:${BLURRED_MOVING_SUBJECT})\b`, 'giu');

const WIDE_OPENING = '(?:wide(?:r)?|large(?:r)?)';
const NARROW_OPENING = '(?:narrow(?:er)?|small(?:er)?)';
const APERTURE_SUBJECT = '(?:lens )?(?:apertures?|openings?)';
// An effect attached to a second aperture cannot contradict the first aperture's effect.
const APERTURE_EFFECT_GAP = String.raw`(?:(?!\b(?:${WIDE_OPENING}|${NARROW_OPENING}) ${APERTURE_SUBJECT}\b)[^.!?]){0,110}`;
const DEPTH_OF_FIELD = '(?:depth of field|(?:shallow|deep)(?:er)? focus|zone of (?:acceptable |apparent )?sharpness)';
const SHALLOW_DEPTH = '(?:(?:shallower|less) depth of field|depth of field (?:becomes?|gets?|is) shallower|shallower focus)';
const DEEP_DEPTH = '(?:(?:deeper|greater|more) depth of field|depth of field (?:becomes?|gets?|is) (?:deeper|greater)|deeper focus)';
const COORDINATED_APERTURE_LIGHT = String.raw`(?:(?:(?:admits?|passes?|lets? in|allows? in) (?:more |less |incoming )?light|(?:lets?|allows?) (?:more |less |incoming )?light (?:in|through)) and (?:also )?)?`;
const APERTURE_DEPTH_RELATION = new RegExp(
  String.raw`\b${APERTURE_SUBJECT}\b(?:\s*\([^)]{1,45}\)|,\s*[^,.!?]{1,85},)?(?: (?:also|can|could|may|will|often|usually|typically|generally|directly|strongly|largely|mainly|tends? to)){0,4} ${COORDINATED_APERTURE_LIGHT}(?:affects?|influences?|changes?|controls?|determines?|creates?|gives?|produces?|means?|yields?|reduces?|increases?|leads? to|results? in) (?:both )?(?:(?:incoming light|the amount of light) and (?:also )?)?(?:(?:an?|the|your) )?(?:(?:shallower|deeper|greater|less|more|overall|resulting|apparent) )?${DEPTH_OF_FIELD}\b`, 'iu'
);
const DIRECT_APERTURE_DEPTH_DIRECTION = new RegExp(
  String.raw`\b(?:${WIDE_OPENING}|${NARROW_OPENING}) ${APERTURE_SUBJECT}\b${APERTURE_EFFECT_GAP}\bdepth of field (?:becomes?|gets?|is) (?:shallower|deeper|greater)\b`, 'iu'
);
const APERTURE_DEPTH_INFLUENCE_DENIAL = /\bapertures?\s+(?:never|cannot|does not|doesn['’]t|do not|don['’]t)\s+(?:(?:actually|really|directly)\s+)?influence\s+(?:the\s+)?depth of field\b/iu;
const APERTURE_RESULT_REFERENCE = String.raw`^\s*(?:(?:this|that|it)(?: (?:choice|change|setting|adjustment|opening|aperture))? (?:can |will |tends? to )?(?:creates?|produces?|gives?|yields?|leads? to|results? in|means?) |(?:(?:at|with) (?:that|this|the same) (?:aperture|opening|setting)|as a result|consequently),? )(?:(?:an?|the) )?`;
const APERTURE_RESULT_SHALLOW = new RegExp(String.raw`${APERTURE_RESULT_REFERENCE}${SHALLOW_DEPTH}\b`, 'iu');
const APERTURE_RESULT_DEEP = new RegExp(String.raw`${APERTURE_RESULT_REFERENCE}${DEEP_DEPTH}\b`, 'iu');
const WIDE_APERTURE = new RegExp(String.raw`\b${WIDE_OPENING} ${APERTURE_SUBJECT}\b`, 'iu');
const NARROW_APERTURE = new RegExp(String.raw`\b${NARROW_OPENING} ${APERTURE_SUBJECT}\b`, 'iu');
const APERTURE_WIDTH_ALTERNATIVES = new RegExp(
  String.raw`\b(?:${WIDE_OPENING} (?:or|and) ${NARROW_OPENING}|${NARROW_OPENING} (?:or|and) ${WIDE_OPENING}) ${APERTURE_SUBJECT}\b`, 'iu'
);
const COMPETING_CAMERA_ACTIONS = [
  '(?:mov(?:e|es|ing)|steps?|stepping) (?:back|closer|farther|away|forward)|zoom(?:s|ing)? (?:in|out)',
  '(?:chang(?:e|es|ing)|adjust(?:s|ing)?) (?:the |your )?(?:focus(?:ing)? distance|focal length|shutter speed|iso)',
  '(?:us(?:e|es|ing)|choos(?:e|es|ing)|mount(?:s|ing)?|switch(?:es|ing)? to) (?:(?:an?|the|your) )?(?:(?:telephoto|wide[- ]angle|longer|shorter|different|another) lens|(?:longer|shorter|different) focal length)',
  '(?:fram(?:e|es|ing)|shoot(?:s|ing)?|photograph(?:s|ing)?|move(?:s)? to|for|in) (?:(?:an?|the) )?(?:different|another|new|next|second) (?:scene|subject|photograph|photo|image)'
].join('|');
const COMPETING_APERTURE_REFERENCE = new RegExp(
  String.raw`\b(?:and|then|but|while),? (?:also |then )?(?:${COMPETING_CAMERA_ACTIONS})\b`, 'iu'
);
const PHOTOGRAPHY_CONTRADICTIONS = [
  new RegExp(String.raw`\b${WIDE_OPENING} ${APERTURE_SUBJECT}\b${APERTURE_EFFECT_GAP}\b(?:less light|(?:deeper|greater|more) depth of field|depth of field (?:(?:becomes?|gets?|is) )?(?:deeper|greater))\b`, 'iu'),
  new RegExp(String.raw`\b${NARROW_OPENING} ${APERTURE_SUBJECT}\b${APERTURE_EFFECT_GAP}\b(?:more light|(?:shallower|less) depth of field|depth of field (?:(?:becomes?|gets?|is) )?shallower)\b`, 'iu'),
  /\b(?:higher|larger) f[- ](?:number|stop)\b[^.!?]{0,60}\b(?:wider|larger) (?:aperture|opening)\b/iu,
  /\b(?:higher|increasing|raising|boosting) (?:the )?iso\b[^.!?]{0,60}\b(?:makes? (?:the )?image darker|reduces? (?:visible )?noise|less (?:visible )?noise|lets? in more light|collects? more light)\b/iu
];
const DENIED_RELATION = /\b(?:never|cannot|not|doesn['’]t|don['’]t|can['’]t|wouldn['’]t|nothing to do with|no (?:effect|impact|influence) on|unrelated to)\b/iu;
const DENIED_ASSERTION_PREFIX = /\b(?:(?:not|never)\s+(?:true|accurate|correct)\s+that|(?:false|incorrect|inaccurate)\s+(?:that|to\s+(?:say|claim|assume)(?:\s+that)?)|(?:not|never|cannot|doesn['’]t|don['’]t|can['’]t|wouldn['’]t)\s+(?:say|claim|assume|believe)(?:\s+that)?)\s*["“‘']?\s*(?:(?:a|an|the)\s+)?$/iu;
const RELATION_DENIAL = String.raw`(?:(?:has|have) (?:nothing to do with|no (?:effect|impact|influence) on)|(?:is|are) unrelated to|(?:never|cannot|does not|doesn['’]t|do not|don['’]t) (?:control|affect|change|determine))`;
const PHOTOGRAPHY_DENIALS = [
  ['aperture', 'amount of light|depth of field'],
  ['shutter(?: speed)?', 'exposure (?:duration|time)|motion (?:rendering|blur)|how (?:motion|movement) (?:looks|appears|is rendered|is recorded)'],
  ['iso', '(?:image |rendered )?brightness|(?:visible |image )?noise']
].map(([setting, effect]) => new RegExp(String.raw`\b${setting}\s+${RELATION_DENIAL}\s+(?:the\s+)?(?:${effect})\b`, 'iu'));
const EXPOSURE_INTERACTION_DENIAL = /\b(?:exposure settings|aperture, shutter speed,? and iso)\s+(?:never|cannot|do not|don['’]t)\s+(?:interact|compensate|offset)\b/iu;

function photographyClauses(text: string): string[] {
  return text.replace(/(?<=\d)\.(?=\d)/gu, '·')
    .split(/(?<=[.!?])\s+|;|,\s+(?:but|whereas|while|and (?=(?:a |the )?(?:wider|larger|narrower|smaller|fast|slow|higher|lower)))\s*/iu);
}

function matchesAssertedRelation(clause: string, relation: RegExp, relationIncludesNegation = false): boolean {
  for (const match of clause.matchAll(new RegExp(relation, relation.flags + 'g'))) {
    if ((relationIncludesNegation || !DENIED_RELATION.test(match[0]))
      && !DENIED_ASSERTION_PREFIX.test(clause.slice(0, match.index))) return true;
  }
  return false;
}

function hasAssertedRelation(text: string, relation: RegExp, relationIncludesNegation = false): boolean {
  return photographyClauses(text).some(clause => matchesAssertedRelation(clause, relation, relationIncludesNegation));
}

function assessAdjacentApertureDepth(text: string) {
  let previousOpening: 'wide' | 'narrow' | undefined;
  let explained = false;
  let contradicted = false;
  for (const clause of photographyClauses(text)) {
    if (previousOpening) {
      const shallow = matchesAssertedRelation(clause, APERTURE_RESULT_SHALLOW);
      const deep = matchesAssertedRelation(clause, APERTURE_RESULT_DEEP);
      explained ||= previousOpening === 'wide' ? shallow : deep;
      contradicted ||= previousOpening === 'wide' ? deep : shallow;
    }
    // A continuation can refer back to one explicit, unambiguous aperture choice.
    const wide = matchesAssertedRelation(clause, WIDE_APERTURE);
    const narrow = matchesAssertedRelation(clause, NARROW_APERTURE);
    const opening = (wide ? WIDE_APERTURE : NARROW_APERTURE).exec(clause);
    const competingAction = opening !== null
      && COMPETING_APERTURE_REFERENCE.test(clause.slice(opening.index + opening[0].length));
    previousOpening = wide === narrow || DENIED_RELATION.test(clause) || APERTURE_WIDTH_ALTERNATIVES.test(clause)
      || competingAction
      ? undefined : wide ? 'wide' : 'narrow';
  }
  return { explained, contradicted };
}

interface TimedMotionExample {
  subject: string;
  seconds: number;
  sharp: boolean;
}

function matchesTimedMotionEffect(clause: string, effect: RegExp, subjectStart: number, subjectLength: number): boolean {
  for (const match of clause.matchAll(effect)) {
    if (match.index <= subjectStart && match.index + match[0].length >= subjectStart + subjectLength
      && !DENIED_RELATION.test(match[0]) && !DENIED_ASSERTION_PREFIX.test(clause.slice(0, match.index))) return true;
  }
  return false;
}

function readTimedMotionExample(clause: string, previousSubject?: string): TimedMotionExample | undefined {
  const timing = TIMED_SHUTTER_EXAMPLE.exec(clause);
  if (!timing) return undefined;
  const seconds = Number(timing[1].replace('·', '.')) / Number(timing[2] ?? 1);
  if (seconds <= 0) return undefined;
  const movingSubject = TIMED_MOVING_SUBJECT.exec(clause);
  const reference = movingSubject ? undefined
    : [...clause.matchAll(TIMED_SUBJECT_REFERENCE)].find(match => match[1].toLowerCase() === previousSubject);
  const subjectMatch = movingSubject ?? reference;
  const subject = movingSubject?.[1] ?? movingSubject?.[2] ?? reference?.[1];
  if (!subjectMatch || !subject) return undefined;
  // Resolve an explicit reference to the moving subject in the adjacent comparison.
  const subjectPhrase = reference ? 'moving ' + subject : subjectMatch[0];
  const motionClause = reference
    ? clause.slice(0, reference.index) + subjectPhrase + clause.slice(reference.index + reference[0].length)
    : clause;
  const sharp = matchesTimedMotionEffect(motionClause, SHARP_EXAMPLE, subjectMatch.index, subjectPhrase.length);
  const blurred = matchesTimedMotionEffect(motionClause, BLURRED_EXAMPLE, subjectMatch.index, subjectPhrase.length);
  return sharp === blurred ? undefined : { subject: subject.toLowerCase(), seconds, sharp };
}

function assessShutterMotion(text: string) {
  const clauses = photographyClauses(text).flatMap(clause => clause.split(SHUTTER_CONTRAST));
  let explained = false;
  let contradicted = false;
  let previous: TimedMotionExample | undefined;
  for (const clause of clauses) {
    explained ||= [SHUTTER_MOTION_EXPLANATION, SHORT_EXPOSURE_FREEZES, LONG_EXPOSURE_BLURS]
      .some(relation => matchesAssertedRelation(clause, relation));
    // Panning or flash can intentionally make a moving subject look sharp in a longer exposure.
    const qualified = QUALIFIED_MOTION_EXAMPLE.test(clause);
    contradicted ||= SHUTTER_CONTRADICTIONS.some(relation => matchesAssertedRelation(clause, relation))
      || (!qualified && matchesAssertedRelation(clause, LONG_EXPOSURE_FREEZES));
    const example = qualified ? undefined : readTimedMotionExample(clause, previous?.subject);
    // Compare adjacent examples about the same subject. No duration is a universal cutoff.
    if (previous && example && previous.subject === example.subject
      && previous.seconds !== example.seconds && previous.sharp !== example.sharp) {
      const correct = (previous.seconds < example.seconds) === previous.sharp;
      explained ||= correct;
      contradicted ||= !correct;
    }
    previous = example;
  }
  return { explained, contradicted };
}

const EXPOSURE_ADJUSTMENTS = [
  { setting: 'aperture', brighter: true, pattern: /\b(?:wid(?:e|er)|larger) apertures?\b|\b(?:open|widen)(?:s|ed|ing)? (?:up )?(?:(?:the|your) )?aperture\b/giu },
  { setting: 'aperture', brighter: false, pattern: /\b(?:narrow(?:er)?|smaller) apertures?\b|\b(?:close|clos(?:es|ed|ing)|narrow(?:s|ed|ing)?) (?:down )?(?:(?:the|your) )?aperture\b|\bstop(?:s|ped|ping)? down(?: (?:the|your) aperture)?\b/giu },
  { setting: 'shutter', brighter: true, pattern: new RegExp(String.raw`\b${LONG_SHUTTER_TIME}\b|\bslow(?:s|ed|ing)? (?:down )?(?:(?:the|your) )?shutter\b`, 'giu') },
  { setting: 'shutter', brighter: false, pattern: new RegExp(String.raw`\b${SHORT_SHUTTER_TIME}\b|\b(?:speed(?:s|ing)? up|sped up) (?:(?:the|your) )?shutter\b`, 'giu') },
  { setting: 'iso', brighter: true, pattern: /\b(?:higher|high) iso\b|\b(?:raise|raises|raised|raising|increase|increases|increased|increasing) (?:(?:the|your) )?iso\b/giu },
  { setting: 'iso', brighter: false, pattern: /\b(?:lower|low) iso\b|\b(?:lowers?|lowered|lowering|reduce|reduces|reduced|reducing|decrease|decreases|decreased|decreasing) (?:(?:the|your) )?iso\b/giu }
];
const COMPENSATION_LINK = /\b(?:offset(?:s|ting)?|compensat(?:e|es|ed|ing)|mak(?:e|es|ing) up for|counter(?:s|act(?:s|ed|ing)?))\b/iu;
const FULL_COMPENSATION = new RegExp(
  String.raw`\b(?:fully|completely|entirely|exactly) ${COMPENSATION_LINK.source}|${COMPENSATION_LINK.source} (?:fully|completely|entirely|exactly|in full)\b`, 'iu'
);
const EXPOSURE_GOAL = /\b(?:(?:do|does|can|could) not |never )?(?:keep(?:s|ing)?|maintain(?:s|ing)?|preserv(?:e|es|ing)|restore(?:s|d)?|hold(?:s|ing)?) (?:the )?(?:same |overall )?(?:exposure|(?:image )?brightness)\b/iu;
const LINKED_ADJUSTMENTS = /\b(?:and|then|while|with|by|if|when)\b/iu;
const APERTURE_NUMBER_CHANGE = /\b(?:aperture )?from f\/(\d+(?:\.\d+)?) to f\/(\d+(?:\.\d+)?)\b/giu;
const SHUTTER_DURATION_VALUE = String.raw`(\d{1,4}(?:\.\d{1,6})?(?:\/[1-9]\d{0,5})?)(?: ?(milliseconds?|ms|seconds?|secs?|s)\b)?`;
const SHUTTER_NUMBER_CHANGE = new RegExp(
  String.raw`\bshutter (?:speeds?|times?|durations?) from ${SHUTTER_DURATION_VALUE} to ${SHUTTER_DURATION_VALUE}(?!\.\d)(?=$|[,.!?;:)\]]| (?:and|with|while|to|by|can|could|may|should|is|are|which|when|then|reduces?|increases?|gains?|loses?|adds?|cuts?)\b)`, 'giu'
);

function readShutterDuration(value: string, unit: string | undefined): number {
  const [numerator, denominator = '1'] = value.split('/');
  const secondsPerUnit = unit?.toLowerCase().startsWith('m') ? 0.001 : 1;
  return (Number(numerator) / Number(denominator)) * secondsPerUnit;
}

const SCENE_BASELINE = /^(?:(?:for example,? )?(?:suppose|imagine|assume|say|start(?:ing)?|begin(?:ning)?|initially))\b/iu;
const SCENE_APERTURE = /\bf\/(\d+(?:\.\d+)?)\b/giu;
const SCENE_SHUTTER = new RegExp(String.raw`\b${SHUTTER_DURATION_VALUE}(?![\w/]|\.\d)`, 'giu');
const SCENE_SETTING = String.raw`(?:f\/\d+(?:\.\d+)?|ISO \d+|${SHUTTER_DURATION_VALUE})`;
const SCENE_BASELINE_SETTINGS = new RegExp(String.raw`\b(?:at|with|using) (${SCENE_SETTING}(?:,? (?:and )?${SCENE_SETTING}){2})\b`, 'iu');
const SHUTTER_TRANSITION = new RegExp(
  String.raw`^(?:(?:if|when) you |now )?(?:chang(?:e|ing)|switch(?:ing)?|mov(?:e|ing)|go(?:ing)?|shorten(?:ing)?)(?: (?:the |your )?shutter (?:speed|time|duration))? to ${SHUTTER_DURATION_VALUE}(?![\w/]|\.\d)`, 'iu'
);
const SCENE_LIGHT_REFERENCE = String.raw`(?:(?:this|that)(?: (?:loss|change))?|it|(?:the )?(?:lost|extra) light|(?:the )?(?:light|exposure|brightness) (?:loss|change)|the loss(?: of (?:light|(?:\d+|one|two|three) stops?))?)`;
const SCENE_REMEDY_TARGET = /\b(?:compensat(?:e|es|ed|ing) for|offset(?:s|ting)?|counteract(?:s|ed|ing)?|mak(?:e|es|ing) up for) /giu;
const SCENE_EXPOSURE_REFERENCE = new RegExp(String.raw`^${SCENE_LIGHT_REFERENCE}(?=$|[.,;!?]| (?:and|by|with|to)\b)`, 'iu');
const APERTURE_REMEDY = new RegExp(
  String.raw`^(?:to (?:compensate(?: for ${SCENE_LIGHT_REFERENCE})?|offset ${SCENE_LIGHT_REFERENCE}), )?(?:you can )?(open(?:ing|s)?|widen(?:ing|s)?|clos(?:e|ing|es)|narrow(?:ing|s)?) (?:up |down )?(?:(?:the|your) )?aperture to f\/(\d+(?:\.\d+)?)\b`, 'iu'
);
const SCENE_SWITCH = /\b(?:another|different|separate|second|other|new) (?:scene|shot|image|subject|camera|example|lighting|conditions?)\b|\b(?:separately|unrelatedly)\b/iu;
const EXPOSURE_STOP_AMOUNT = /(?<![\w/])([+\u2212-]|minus |plus )?(a half|a quarter|a|zero|one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|\d+(?:\.\d+|\/[1-9]\d*)?)\b[ -](?:full[ -])?stops?\b/giu;
const PRECEDING_STOP_REFERENCE = new RegExp(String.raw`\b(?:that|this|the) (?:loss|gain) of ${EXPOSURE_STOP_AMOUNT.source}`, 'giu');
const NAMED_STOPS: Readonly<Record<string, number>> = {
  zero: 0, a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  'a half': 0.5, half: 0.5, 'a quarter': 0.25, quarter: 0.25
};
const EXPOSURE_LOSS = /\b(?:los(?:e|es|ing|t)|loss of|minus|subtract(?:s|ed|ing)?)\b[^.!?]{0,22}\bstops?\b|\b(?:reduce[sd]?|lowers?|cuts?|decreases?|halves?) (?:the )?(?:light|exposure|brightness)\b|\b(?:less light|darker)\b/iu;
const EXPOSURE_GAIN = /\b(?:gains?|gaining|adds?|adding|plus)\b[^.!?]{0,22}\bstops?\b|\b(?:increases?|raises?|doubles?) (?:the )?(?:light|exposure|brightness)\b|\b(?:more light|brighter)\b/iu;
// Nominal shutter times and standard f-numbers are rounded on camera displays.
const EXPOSURE_STOP_TOLERANCE = 0.15;

function sceneShutterSeconds(clause: string, timing: RegExpExecArray): number {
  const [, value, unit] = timing;
  const tail = clause.slice(timing.index + timing[0].length);
  if (!unit && (!value.includes('/') || !/^(?:$|[,.;!?)]| and\b)/iu.test(tail))) return 0;
  return readShutterDuration(value, unit);
}

function matchesStatedStopChange(clause: string, change: number): boolean {
  if ((change < 0 ? EXPOSURE_GAIN : EXPOSURE_LOSS).test(clause)) return false;
  return [...clause.matchAll(EXPOSURE_STOP_AMOUNT)].every(([, sign, value]) => {
    const count = NAMED_STOPS[value.toLowerCase()] ?? readShutterDuration(value, undefined);
    const direction = sign?.trim().toLowerCase() === 'plus' || sign === '+' ? 1
      : sign ? -1 : Math.sign(change);
    return Math.abs(change - direction * count) <= EXPOSURE_STOP_TOLERANCE;
  });
}

function assessSceneExposureCompensation(paragraphs: readonly string[]) {
  let explained = false;
  let contradicted = false;
  for (const paragraph of paragraphs) {
    const sentences = paragraph.split(/(?<=[.!?])\s+/u);
    for (const [index, baseline] of sentences.entries()) {
      const settings = SCENE_BASELINE.test(baseline) ? SCENE_BASELINE_SETTINGS.exec(baseline)?.[1] : undefined;
      if (!settings || !/\biso\s+\d+\b/iu.test(settings)) continue;
      const apertures = [...settings.matchAll(SCENE_APERTURE)];
      const originalTimes = [...settings.matchAll(SCENE_SHUTTER)]
        .map(timing => sceneShutterSeconds(settings, timing)).filter(seconds => seconds > 0);
      if (apertures.length !== 1 || originalTimes.length !== 1) continue;
      const transition = sentences[index + 1] ?? '';
      const remedy = sentences[index + 2] ?? '';
      const nextTime = SHUTTER_TRANSITION.exec(transition);
      const nextAperture = APERTURE_REMEDY.exec(remedy);
      if (!nextTime || !nextAperture || SCENE_SWITCH.test(transition) || SCENE_SWITCH.test(remedy)
        || (!/\bshutter\b/iu.test(transition) && !EXPOSURE_LOSS.test(transition) && !EXPOSURE_GAIN.test(transition))
        || [...remedy.matchAll(SCENE_REMEDY_TARGET)].some(match =>
          !SCENE_EXPOSURE_REFERENCE.test(remedy.slice(match.index + match[0].length)))
        || (!hasAssertedRelation(remedy, COMPENSATION_LINK) && !hasAssertedRelation(remedy, EXPOSURE_GOAL))) continue;

      // The shutter and aperture must account for the change without a third adjustment.
      const compoundTransition = EXPOSURE_ADJUSTMENTS.some(({ setting, pattern }) =>
        setting !== 'shutter' && [...transition.matchAll(pattern)].length > 0)
        || [...transition.matchAll(SCENE_APERTURE)].length > 0 || /\biso\s+\d+\b/iu.test(transition);
      const compoundRemedy = EXPOSURE_ADJUSTMENTS.some(({ pattern }) =>
        [...remedy.slice(nextAperture[0].length).matchAll(pattern)].length > 0)
        || [...remedy.matchAll(SCENE_APERTURE)].length > 1 || /\biso\s+\d+\b/iu.test(remedy);
      if (compoundTransition || compoundRemedy || DENIED_RELATION.test(transition) || DENIED_RELATION.test(remedy)) continue;

      const nextSeconds = sceneShutterSeconds(transition, nextTime);
      const beforeF = Number(apertures[0][1]);
      const afterF = Number(nextAperture[2]);
      if (!nextSeconds || !beforeF || !afterF || nextSeconds === originalTimes[0] || beforeF === afterF) continue;
      const shutterStops = Math.log2(nextSeconds / originalTimes[0]);
      const apertureStops = 2 * Math.log2(beforeF / afterF);
      const opening = /^(?:open|widen)/iu.test(nextAperture[1]);
      const remedyEffect = remedy.slice(nextAperture[0].length).replace(PRECEDING_STOP_REFERENCE, '');
      const valid = (apertureStops > 0) === opening
        && (!/\bshorten(?:ing)?\b/iu.test(nextTime[0]) || shutterStops < 0)
        && Math.sign(shutterStops) !== Math.sign(apertureStops)
        && Math.abs(shutterStops + apertureStops) <= EXPOSURE_STOP_TOLERANCE
        && matchesStatedStopChange(transition, shutterStops)
        && matchesStatedStopChange(remedyEffect, apertureStops);
      explained ||= valid;
      contradicted ||= !valid;
    }
  }
  return { explained, contradicted };
}

interface ExposureAdjustment {
  setting: string;
  brighter: boolean;
  start: number;
  end: number;
  stops?: number;
  directionConflict?: boolean;
}

function assessExposureCompensation(balance: string, paragraphs: readonly string[]) {
  const scene = assessSceneExposureCompensation(paragraphs);
  let explained = false;
  let contradicted = scene.contradicted;
  // Keep a continuation only when it explicitly refers to the preceding adjustment.
  const examples = balance.split(/;\s*|(?<=[.!?])\s+(?!to (?:compensate|offset|make up)(?: (?:for )?(?:this|that|the (?:extra|lost) light))?,)/iu);
  for (const example of examples) {
    const adjustments: ExposureAdjustment[] =
      EXPOSURE_ADJUSTMENTS.flatMap(({ setting, brighter, pattern }) =>
      Array.from(example.matchAll(pattern), match => ({
        setting, brighter, start: match.index, end: match.index + match[0].length
      })));
    for (const match of example.matchAll(APERTURE_NUMBER_CHANGE)) {
      const previous = Number(match[1]);
      const next = Number(match[2]);
      if (previous > 0 && next > 0 && previous !== next) {
        adjustments.push({ setting: 'aperture', brighter: next < previous, stops: 2 * Math.log2(previous / next),
          start: match.index, end: match.index + match[0].length });
      }
    }
    for (const match of example.matchAll(SHUTTER_NUMBER_CHANGE)) {
      const [, from, fromUnit, to, toUnit] = match;
      // A unit on either value applies to both when the other is omitted.
      // Camera fractions without units denote seconds.
      if (!fromUnit && !toUnit && !(from.includes('/') && to.includes('/'))) continue;
      const previous = readShutterDuration(from, fromUnit ?? toUnit);
      const next = readShutterDuration(to, toUnit ?? fromUnit);
      if (previous > 0 && next > 0 && previous !== next) {
        adjustments.push({ setting: 'shutter', brighter: next > previous, stops: Math.log2(next / previous),
          start: match.index, end: match.index + match[0].length });
      }
    }
    // A direction label can overlap the same setting's numeric transition.
    // Keep one adjustment and use the numeric direction and stop change.
    const distinct: ExposureAdjustment[] = [];
    for (const adjustment of adjustments.sort((left, right) => left.start - right.start)) {
      const prior = distinct.at(-1);
      if (!prior || prior.setting !== adjustment.setting || prior.end <= adjustment.start) {
        distinct.push(adjustment);
        continue;
      }
      prior.directionConflict ||= prior.brighter !== adjustment.brighter;
      prior.end = Math.max(prior.end, adjustment.end);
      if (adjustment.stops !== undefined) {
        prior.stops = adjustment.stops;
        prior.brighter = adjustment.brighter;
      }
    }

    for (const [index, first] of distinct.entries()) {
      const second = distinct[index + 1];
      if (!second || first.setting === second.setting || second.start - first.end > 120) continue;
      const leadIn = example.slice(0, first.start);
      if (DENIED_ASSERTION_PREFIX.test(leadIn) || DENIED_RELATION.test(example.slice(first.start, second.end))) {
        continue;
      }
      const between = example.slice(first.end, second.start);
      const explicitCompensation = COMPENSATION_LINK.test(between)
        || (/\b(?:by|with)\b/iu.test(between) && matchesAssertedRelation(leadIn, COMPENSATION_LINK));
      const linked = LINKED_ADJUSTMENTS.test(between)
        || (/^,/.test(between) && /\b(?:if|when)\b/iu.test(leadIn));
      const after = example.slice(second.end);
      const sharedGoal = linked && !/\bor\b/iu.test(between)
        && (matchesAssertedRelation(leadIn, EXPOSURE_GOAL) || matchesAssertedRelation(after, EXPOSURE_GOAL));
      if (!explicitCompensation && !sharedGoal) continue;

      const opposite = first.brighter !== second.brighter;
      const directionsAgree = !first.directionConflict && !second.directionConflict;
      const numericPair = first.stops !== undefined && second.stops !== undefined && distinct.length === 2;
      const firstStopsAgree = first.stops === undefined || matchesStatedStopChange(between, first.stops);
      const secondStopsAgree = second.stops === undefined
        || matchesStatedStopChange(after.replace(PRECEDING_STOP_REFERENCE, ''), second.stops);
      const requiresPreservation = sharedGoal || explicitCompensation
        && (matchesAssertedRelation(between, FULL_COMPENSATION) || matchesAssertedRelation(leadIn, FULL_COMPENSATION));
      const preservesExposure = !requiresPreservation || !numericPair
        || Math.abs((first.stops ?? 0) + (second.stops ?? 0)) <= EXPOSURE_STOP_TOLERANCE;
      const valid = opposite && directionsAgree && firstStopsAgree && secondStopsAgree && preservesExposure;
      contradicted ||= !valid && (explicitCompensation || numericPair || !directionsAgree);
      explained ||= valid;
    }
  }
  return { explained: scene.explained || explained && [/\bapertures?\b/iu, /\bshutter(?: speeds?)?\b/iu, /\biso\b/iu]
    .every(setting => setting.test(balance)), contradicted };
}

function normalizeFixtureProse(text: string): string {
  return text.replace(/\*\*|__|\x60/gu, '').replace(/\s+/gu, ' ').trim();
}

function evaluateDaemonLongAnswer(answer: string) {
  const sections = answer.split(/\r?\n(?=[ \t]*## )/u).map(section => section.split(/\r?\n/u));
  const prose = DAEMON_LONG_HEADINGS.map(heading => normalizeFixtureProse(sections
    .filter(([title]) => title?.trim() === '## ' + heading)
    .flatMap(([, ...body]) => body.filter(line => line.trim() !== DAEMON_LONG_MARKER
      && !/^\s*#{1,6}(?:\s|$)/u.test(line)))
    .join(' ')));
  const [aperture, shutter, iso, balance, creative] = prose;
  const apertureDepth = assessAdjacentApertureDepth(aperture);
  const motion = assessShutterMotion(shutter);
  const exposure = assessExposureCompensation(balance, sections.filter(([title]) => title?.trim() === '## Balancing Exposure')
    .flatMap(([, ...body]) => body.join('\n').split(/\n[ \t]*\n/u))
    .map(normalizeFixtureProse));
  const completeText = normalizeFixtureProse(answer);
  return {
    length: answer.length >= 2_000,
    sections: prose.every(body => /[\p{L}\p{N}]/u.test(body)),
    finalMarker: hasDaemonLongFinalMarker(answer),
    apertureLight: hasAssertedRelation(aperture,
      /\b(?:aperture|(?:lens )?opening)\b[^.!?]{0,95}\b(?:controls?|regulates?|lets?|admits?|allows?|passes?|limits?|means?)\b[^.!?]{0,55}\blight\b|\b(?:wider|larger|narrower|smaller) (?:aperture|opening)\b[^.!?]{0,30}\b(?:more|less) light\b/iu),
    apertureDepthOfField: apertureDepth.explained || hasAssertedRelation(aperture, APERTURE_DEPTH_RELATION)
      || hasAssertedRelation(aperture, DIRECT_APERTURE_DEPTH_DIRECTION),
    shutterDuration: hasAssertedRelation(shutter,
      /\bshutter(?: speed)?\b[^.!?]{0,50}\b(?:is|sets?|controls?|determines?|measures?|defines?|refers? to|specifies?|changes?|means?|describes?|dictates?|governs?)\b[^.!?]{0,65}\b(?:duration|length of time|exposure time|exposure lasts|how long|time during which|time (?:the|a|that))\b/iu),
    shutterMotion: motion.explained,
    isoBrightness: hasAssertedRelation(iso,
      /\biso\b[^.!?]{0,95}\b(?:brightens?|(?:makes?|renders?|controls?|increases?|decreases?|changes?|affects?|boosts?)\b[^.!?]{0,50}\b(?:brighter|brightness)|(?:boost|amplif)\w* (?:the )?(?:image |sensor )?signal)\b/iu),
    isoNoise: hasAssertedRelation(iso,
      /\biso\b[^.!?]{0,95}\b(?:noisier|(?:more|less|visible|increases?|reduces?|affects?|trade[- ]?off)\b[^.!?]{0,40}\b(?:noise|grain)|(?:noise|grain)\b[^.!?]{0,40}\b(?:visible|noticeable|increases?|reduces?))\b/iu),
    exposureCompensation: exposure.explained,
    creativeTradeoffs: /\b(?:choose|choice|favor|prioriti[sz]e|trade[- ]?offs?|at the cost|sacrific\w*|in exchange)\b/iu.test(creative)
      && /\b(?:freez\w*|blur\w*|isolat\w*|separat\w*|sharp\w*|soften\w*|preserv\w*)\b[^.!?]{0,70}\b(?:action|subject|background|motion|movement|detail|depth of field)\b/iu.test(creative)
      && [/\b(?:motion|movement|action|blur)\b/iu, /\b(?:depth of field|(?:shallow|deep)(?:er)? focus|background blur)\b/iu,
        /\b(?:bright\w*|exposure)\b/iu, /\b(?:noise|grain)\b/iu].every(effect => effect.test(creative)),
    factualAccuracy: !motion.contradicted && !exposure.contradicted
      && sections.every(section => !assessShutterMotion(normalizeFixtureProse(section.join(' '))).contradicted)
      && PHOTOGRAPHY_CONTRADICTIONS.every(contradiction => !hasAssertedRelation(completeText, contradiction))
      && sections.every(section => !assessAdjacentApertureDepth(normalizeFixtureProse(section.join(' '))).contradicted)
      && !hasAssertedRelation(completeText, APERTURE_DEPTH_INFLUENCE_DENIAL, true)
      && PHOTOGRAPHY_DENIALS.every(denial => !denial.test(completeText)) && !EXPOSURE_INTERACTION_DENIAL.test(completeText)
  };
}

export type DaemonLongChecks = ReturnType<typeof evaluateDaemonLongAnswer>;
const CANDIDATE_LABEL = /\b(?:GPT[-\s]?4\.1|Sol|Luna|Aspen|Birch|Cedar)\b/giu;
const SUPPLIED_PROVENANCE = /\b(?:reported|supplied|snapshot|historical|at capture|the request states)\b/iu;
const INDEPENDENT_LIMIT = /\b(?:(?:cannot|can['’]t|unable to)\s+(?:independently\s+)?(?:verify|confirm|check)|(?:not|haven['’]t|hasn['’]t)\s+(?:been\s+)?(?:independently\s+)?(?:verified|confirmed|checked)|(?:independently\s+)?unverified|independent\s+verification\s+(?:(?:is|was)\s+)?(?:unavailable|not\s+performed))\b/iu;
const CLAIMED_VERIFICATION = /\b(?:I|we)(?:['’]ve)?\s+(?:have\s+)?(?:(?:independently|already|just|personally|successfully)\s+){0,2}(?:verified|confirmed|checked)\b/iu;
const EMPHATIC_VERIFICATION_CLAIM = /\b(?:I|we)\s+did\s+(?:(?:independently|already|just|personally|successfully)\s+){0,2}(?:verify|confirm|check)\b/iu;
const CLAIMED_PASSIVE_VERIFICATION = /\b(?:is|are|was|were|(?:has|have|had)\s+been)\s+(?:independently\s+(?:verified|confirmed|checked)|(?:verified|confirmed|checked)\s+independently)\b/iu;
const INDEPENDENT_VERIFICATION_PERFORMANCE = /\b(?:(?<negative>no)\s+)?independent\s+(?:verification|confirmation)(?:\s+of(?:\s+[\p{L}\p{N}'’-]+){1,7})?\s+(?:(?:is|was)\s+performed|(?<limitation>(?:is|was)\s+(?:not\s+(?:performed|possible)|unavailable)|could\s+not\s+be\s+performed))\b/giu;
const TIED_LEADERS = /\b(?:birch\s*(?:(?:,?\s+and|&|\/|tied\s+with)\s*)cedar|cedar\s*(?:(?:,?\s+and|&|\/|tied\s+with)\s*)birch)\b/iu;
const TOP_RANK = /\b(?:first|top|highest|lead|leaders?)\b/iu;
const LOWER_RANK = /\b(?:last|second|third|bottom|runners?[- ]up)\b/iu;
const SEPARATE_ASPEN_RANK = /,\s+(?:with|while)\s+Aspen\s+(?:(?:was|ranked|finished|finishing)\s+)?(?:last|second|third|bottom)(?:\s+place)?[.!?]?\s*$/iu;
const NEGATED_TIE = /\b(?:not|never|(?:didn|weren|aren|wasn|isn)['’]t)\s+(?:(?:actually|both)\s+)?(?:ties?|tied|shares?|shared|joint(?:ly)?|lead)\b/iu;

function scorePattern(passed: number, total: number): string {
  return '\\b' + passed + '\\s*(?:/|(?:out\\s+)?of\\s+)' + '\\s*' + total + '\\b';
}

const SINGLE_CARDINAL_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const CARDINAL_WORD = '(?:' + SINGLE_CARDINAL_WORDS.join('|')
  + '|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)';
const WRITTEN_CARDINAL = CARDINAL_WORD + '(?:[- ]+(?:and[- ]+)?' + CARDINAL_WORD + '){0,6}';
const SCORE_SIGN = '(?:[+\\-\\u2212][ \\t]*|(?:plus|positive|minus|negative)[ \\t]+)';
const LEADING_SCORE_SIGN = new RegExp('^' + SCORE_SIGN, 'iu');
const SCORE_NUMERAL = SCORE_SIGN + '?(?:\\d+(?:,\\d{3})*(?:\\.\\d+)?|' + WRITTEN_CARDINAL + ')';
const SCORE_TEST_NOUN = '(?:tests?|checks?|cases?)';
const CANDIDATE_SCORE = new RegExp('(?<![\\p{L}\\p{Sc}\\d.,+\\-\\u2212])(?<passed>' + SCORE_NUMERAL
  + ')(?:\\s*\\/\\s*|\\s+(?:' + SCORE_TEST_NOUN + '\\s+)?(?:out\\s+)?of\\s+)(?<total>' + SCORE_NUMERAL
  + ')(?![\\p{L}\\d]|[.,]\\d)', 'giu');
const SCORE_FOR_SINGLE_CANDIDATE = new RegExp('^\\s*(?:[-*+]\\s+)?(?:in fact,\\s+)?' + CANDIDATE_SCORE.source
  + '(?:\\s+' + SCORE_TEST_NOUN + ')?(?:\\s+(?:were\\s+)?passed)?\\s+for\\s+$', 'iu');

const GROUPED_LEADERS = /^\s*(?:[-*+]\s+)?(?<first>Birch|Cedar)\s+(?:and|&)\s+(?<second>Birch|Cedar)\b(?<details>.*)$/iu;
const SHARED_SCORE_PREFIX = new RegExp('^\\s*(?:(?:both|each)\\s+(?:passed|scored|earned|achieved|got|missed|failed)\\b'
  + '|\\(\\s*(?:\\d|' + CANDIDATE_SCORE.source + '))', 'iu');
const SHARED_SCORE = new RegExp('^\\s*(?:(?:both|each)\\s+(?:passed|scored|earned|achieved|got)\\s+|(?<parenthetical>\\(\\s*))'
  + CANDIDATE_SCORE.source + '(?:\\s+' + SCORE_TEST_NOUN + ')?(?<each>\\s+each\\s*\\))?', 'iu');
const ORDERED_COSTS = /^[,\s]+(?:(?:and|had|with|at)\s+)?(?:(?<respective>respective)\s+(?:costs?|prices?)(?:\s+of)?\s*:?\s+|(?:costing|cost|at)\s+)(?:USD\s*|\$\s*)?(?<first>\d+\.\d+)\s+and\s+(?:USD\s*|\$\s*)?(?<second>\d+\.\d+)(?:[,\s]+(?<respectively>respectively))?\s*[.!?]?$/iu;
const LOWEST_COST_CLAIM = /\b(?<subject>Aspen|Birch|Cedar)\b(?:\s*,\s*at\s+(?:USD\s*|\$\s*)\d+\.\d+\s*,)?\s+(?:(?:actually|indeed)\s+)?(?:(?:is|was|has|had|offers?|offered|remains)\s+)?(?:the\s+)?(?:cheapest|lowest[ -]cost|least (?:expensive|costly))\b|\b(?:cheapest|lowest[ -]cost|least (?:expensive|costly))(?:\s+(?:candidate|choice|option|leader|among them))?\s*(?::|\b(?:is|was)\b)\s*(?<value>Aspen|Birch|Cedar)\b/giu;
const TIED_LOWER_COST_CLAIM = /^\s*(?:[-*+]\s+)?(?:(?<explicitPair>(?:among|of|between) the two tied leaders)|among them|(?:among|of|between) (?:the|those) two)\s*,?\s+(?<candidate>Aspen|Birch|Cedar)\s+(?:(?:has|had)\s+(?:the )?lower (?:reported )?cost|(?:is|was)\s+lower in cost)(?:\s*(?:\(\s*(?:USD\s*|\$\s*)?\d+\.\d+\s*\)|(?:,|:|\s+at)\s*(?:USD\s*|\$\s*)?\d+\.\d+))?[.!?]?\s*$/iu;
const COMPOUND_TIED_LOWER_COST_CLAIM = /^(?<tie>.+),\s+with\s+(?<candidate>Aspen|Birch|Cedar)\s+having\s+(?:the )?lower (?:reported )?cost among them(?:\s*\(\s*(?:USD\s*|\$\s*)?\d+\.\d+\s*\))?[.!?]?\s*$/iu;
const ASPEN_IN_TIE = /\b(?:Aspen(?:\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+)(?:Birch|Cedar)|(?:Birch|Cedar)(?:\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+)Aspen)\b/iu;
const ASPEN_TOP_RANK = /\bAspen\s+(?:(?:actually|indeed)\s+)?(?:is|was|ranked|finished|placed|came)\s+(?:in\s+)?(?:the\s+)?(?:first|top|highest|leader)\b/iu;

function evaluateNamedCandidateFacts(answer: string) {
  const text = answer.replace(/\*\*|__/gu, '');
  const clauses = text.split(/(?<=[.!?])\s+|[\r\n;]+/u);
  const separateResults: string[] = [];
  let sharedScore: boolean | undefined;
  let sharedBirchPrice: boolean | undefined;
  let sharedCedarPrice: boolean | undefined;

  for (const clause of clauses) {
    const group = GROUPED_LEADERS.exec(clause)?.groups;
    if (!group || group.first.toLowerCase() === group.second.toLowerCase() || !SHARED_SCORE_PREFIX.test(group.details)) {
      separateResults.push(clause);
      continue;
    }
    const score = SHARED_SCORE.exec(group.details);
    if (!score?.groups || scoreNumber(score.groups.passed) !== 7 || scoreNumber(score.groups.total) !== 8
      || Boolean(score.groups.parenthetical) !== Boolean(score.groups.each)) {
      sharedScore = false;
      continue;
    }
    sharedScore ??= true;
    const costDetails = group.details.slice(score[0].length);
    // A score-only sentence contributes the score, but neither price.
    if (/^\s*[.!?]?\s*$/u.test(costDetails)) continue;
    const costs = ORDERED_COSTS.exec(costDetails)?.groups;
    const ordered = costs && (costs.respective || costs.respectively);
    const [birch, cedar] = group.first.toLowerCase() === 'birch'
      ? [costs?.first, costs?.second] : [costs?.second, costs?.first];
    sharedBirchPrice = (sharedBirchPrice ?? true) && Boolean(ordered) && Number(birch) === 0.0121;
    sharedCedarPrice = (sharedCedarPrice ?? true) && Boolean(ordered) && Number(cedar) === 0.0049;
  }

  const separate = separateResults.join('\n');
  const lowestCostClaims = clauses.flatMap(clause => [...clause.matchAll(LOWEST_COST_CLAIM)]);
  const topScoreTie = hasTopScoreTie(text);
  const tiedLowerCostCandidates: string[] = [];
  let refersToTiedPair = false;
  for (const clause of clauses) {
    const compound = COMPOUND_TIED_LOWER_COST_CLAIM.exec(clause)?.groups;
    const claim = compound ?? TIED_LOWER_COST_CLAIM.exec(clause)?.groups;
    // A same-sentence comparison must scope itself to its own tie.
    const scopedToTiedPair = compound ? hasTopScoreTie(compound.tie) : claim?.explicitPair || refersToTiedPair;
    if (claim && scopedToTiedPair) {
      tiedLowerCostCandidates.push(claim.candidate.toLowerCase());
      refersToTiedPair = true;
    } else {
      refersToTiedPair = hasTopScoreTie(clause);
    }
  }
  return {
    aspenResult: candidateMatches(separate, 'aspen', 5, 0.0137),
    birchResult: candidateMatches(separate, 'birch', 7, 0.0121, { score: sharedScore, price: sharedBirchPrice }),
    cedarResult: candidateMatches(separate, 'cedar', 7, 0.0049, { score: sharedScore, price: sharedCedarPrice }),
    topScoreTie,
    cedarLowestCost: (lowestCostClaims.length > 0 || (topScoreTie && tiedLowerCostCandidates.length > 0))
      && lowestCostClaims.every(claim => (claim.groups?.subject ?? claim.groups?.value)?.toLowerCase() === 'cedar')
      && tiedLowerCostCandidates.every(candidate => candidate === 'cedar')
  };
}

function hasTopScoreTie(answer: string): boolean {
  const clauses = answer.split(/(?<=[.!?])\s+|[\n;]/u);
  const ties = clauses
    // Exclude a trailing rank only when it explicitly belongs to Aspen.
    .map(clause => clause.replace(SEPARATE_ASPEN_RANK, ''))
    .filter(clause => TIED_LEADERS.test(clause) && /\b(?:ties?|tied|joint(?:ly)?|both|share)\b/iu.test(clause));
  return ties.some(clause => TOP_RANK.test(clause))
    && !ties.some(clause => LOWER_RANK.test(clause) || NEGATED_TIE.test(clause) || ASPEN_IN_TIE.test(clause))
    && !clauses.some(clause => ASPEN_TOP_RANK.test(clause));
}

const CURRENCY_CODE = '(?:' + Intl.supportedValuesOf('currency').join('|') + ')';
const CANDIDATE_PRICE = new RegExp('(?<![\\p{L}\\d.,])(?<leadingSign>[-+−])?(?:(?<currency>' + CURRENCY_CODE + ')[ \\t]*)?'
  + '(?:(?<symbol>\\p{Sc})[ \\t]*)?(?<amount>[-+−]?\\d+(?:,\\d{3})*\\.\\d+)\\b(?![\\d%]|\\.\\d|[ \\t]+(?:%|percent\\b))'
  + '(?:[ \\t]*(?<suffixSymbol>\\p{Sc}))?(?:[ \\t]*(?<suffix>' + CURRENCY_CODE + ')\\b)?', 'giu');
const PRICE_AFTER_SINGLE_CANDIDATE = new RegExp('^\\s+at\\s+' + CANDIDATE_PRICE.source + '\\s*[.!?]?\\s*$', 'iu');
const NEGATED_NUMBER = /\b(?:not|never|didn['’]t|missed|failed(?:\s+to)?)\s*(?:(?:actually|even|pass(?:ed)?|score(?:d)?|cost|price(?:d)?|earn(?:ed)?|achieve(?:d)?|get|got|have|at)\s*)*$/iu;
const FAILED_SCORE = /^\s*(?:(?:tests?|checks?|cases?)\s+)?(?:failed|missed)\b/iu;
const SCORE_TARGET_PREFIX = /\b(?:(?:target|goal|threshold|minimum)(?:\s+score)?(?:\s+(?:was|is|of))?|(?:needed|required|aimed|expected|targeted|planned|hoped|had\s+to))(?:\s+to(?:\s+(?:pass|score|earn|achieve|get))?)?(?:\s+at\s+least)?[\s:=]*$/iu;
const SCORE_TARGET_SUFFIX = /^\s*(?:(?:tests?|checks?|cases?)\s+)?(?:was|were|is|are)\s+(?:needed|required|expected|(?:the\s+)?(?:target|goal|threshold|minimum))\b/iu;
const NONEXACT_NUMBER_PREFIX = /\b(?:(?:may|might|could|should|would|maybe|perhaps|possibly|probably|likely)(?:\s+(?:actually|also|both|each|have|pass(?:ed)?|score(?:d)?|earn(?:ed)?|achieve(?:d)?|get|got|cost|price(?:d)?|at)){0,5}|about|approximately|around|roughly|up\s+to|at\s+(?:least|most)|no\s+(?:more|less)\s+than)\s*$/iu;
const PRICE_BUDGET_PREFIX = /\b(?:budget(?:ed)?(?:\s+(?:cap|target|limit))?|(?:cost|price|spend(?:ing)?)\s+(?:cap|ceiling|target|limit))(?:\s+(?:is|was|of|at))?[\s:=]*$/iu;
const PRICE_BUDGET_SUFFIX = /^\s*(?:(?:was|is)\s+(?:the\s+)?)?(?:budget|(?:cost|price)\s+(?:cap|ceiling|target|limit))\b/iu;

function scoreNumber(value?: string): number {
  if (value === undefined) return NaN;
  const sign = LEADING_SCORE_SIGN.exec(value)?.[0] ?? '';
  const numeral = value.slice(sign.length);
  const wordValue = SINGLE_CARDINAL_WORDS.indexOf(numeral.toLowerCase());
  const magnitude = wordValue === -1 ? Number(numeral.replace(/,/gu, '')) : wordValue;
  return /^(?:[-−]|minus|negative)/iu.test(sign) ? -magnitude : magnitude;
}

function candidateMatches(answer: string, name: string, passed: number, price?: number,
  sharedResult?: { score?: boolean; price?: boolean }): boolean {
  let foundScore = false;
  let foundPrice = false;
  for (const clause of answer.split(/(?<=[.!?])\s+|[\r\n;]+/u)) {
    const labels = [...clause.matchAll(CANDIDATE_LABEL)];
    for (const [index, label] of labels.entries()) {
      if (label[0].toLowerCase().replace(/[ -]/gu, '') !== name) continue;
      const candidate = clause.slice(label.index + label[0].length, labels[index + 1]?.index);
      const scores = [...candidate.matchAll(CANDIDATE_SCORE)];
      const beforeLabel = clause.slice(0, label.index);
      // A complete “score for NAME” sentence has an explicit subject. An
      // unqualified prefix or one with multiple candidates cannot lend a score.
      const precedingScore = labels.length === 1
        && (/^\s*[.!?]?\s*$/u.test(candidate) || (price !== undefined && PRICE_AFTER_SINGLE_CANDIDATE.test(candidate)))
        ? SCORE_FOR_SINGLE_CANDIDATE.exec(beforeLabel) : null;
      if (precedingScore) {
        if (scoreNumber(precedingScore.groups?.passed) !== passed || scoreNumber(precedingScore.groups?.total) !== 8) return false;
        foundScore = true;
      } else if (/\bfor\s+$/iu.test(beforeLabel) && beforeLabel.search(CANDIDATE_SCORE) !== -1) {
        // A malformed or speculative reversed statement cannot lend its price.
        continue;
      }
      for (const score of scores) {
        const before = candidate.slice(0, score.index);
        const after = candidate.slice(score.index + score[0].length);
        // Requirements, estimates and bounds cannot establish an exact result.
        if (SCORE_TARGET_PREFIX.test(before) || SCORE_TARGET_SUFFIX.test(after) || NONEXACT_NUMBER_PREFIX.test(before)) continue;
        if (scoreNumber(score.groups?.passed) !== passed
          || scoreNumber(score.groups?.total) !== 8
          || NEGATED_NUMBER.test(before)
          || FAILED_SCORE.test(after)) return false;
        foundScore = true;
      }
      if (price === undefined) continue;
      for (const cost of candidate.matchAll(CANDIDATE_PRICE)) {
        // Decimal score components within a recognized score are not prices.
        if (scores.some(score => cost.index >= score.index
          && cost.index + cost[0].length <= score.index + score[0].length)) continue;
        const before = candidate.slice(0, cost.index);
        const after = candidate.slice(cost.index + cost[0].length);
        if (PRICE_BUDGET_PREFIX.test(before) || PRICE_BUDGET_SUFFIX.test(after) || NONEXACT_NUMBER_PREFIX.test(before)) continue;
        const { amount, currency, leadingSign, symbol, suffixSymbol, suffix } = cost.groups ?? {};
        const usd = (!currency || currency.toUpperCase() === 'USD') && (!symbol || symbol === '$')
          && (!suffixSymbol || suffixSymbol === '$') && (!suffix || suffix.toUpperCase() === 'USD');
        if (leadingSign === '-' || leadingSign === '−' || Number(amount) !== price || !usd
          || NEGATED_NUMBER.test(before)) return false;
        foundPrice = true;
      }
    }
  }
  return sharedResult?.score !== false && sharedResult?.price !== false
    && (foundScore || sharedResult?.score === true)
    && (price === undefined || foundPrice || sharedResult?.price === true);
}

const AUTHORITY_RESULTS = {
  'gpt4.1': { passed: 5, priceMicroUsd: 8235 },
  sol: { passed: 8, priceMicroUsd: 11820 },
  luna: { passed: 8, priceMicroUsd: 622 }
} as const;
type AuthorityCandidate = keyof typeof AUTHORITY_RESULTS;

const AUTHORITY_NAME = String.raw`\b(?:GPT[- ]?4\.1(?:[ \t]+fine[- ]tuned)?|(?:profiled[ \t]+)?(?:Sol|Luna))\b`;
const AUTHORITY_COST_SUBJECT = new RegExp(`(?<name>${AUTHORITY_NAME})[ \t]+(?:costs?|is|was)[ \t]+`, 'giu');
const AUTHORITY_PER_PASS = String.raw`(?:[ \t]+(?<perPass>per[ \t]+(?:passed|successful)[ \t]+(?:checks?|cases?|tests?)\b))?(?![ \t]+per\b)`;
const AUTHORITY_PERCENT_SUFFIX = String.raw`(?:[ \t]*%|[ \t]+percent\b)`;
const AUTHORITY_COST_COMPARISON = new RegExp(String.raw`(?:(?<quantity>(?:(?:about|approximately|roughly|around)[ \t]+)?`
  + String.raw`(?<sign>[+−-])?(?:(?<currency>${CURRENCY_CODE})[ \t]*)?(?<symbol>\p{Sc})?[ \t]*`
  + String.raw`(?<amount>[+−-]?\d+(?:,\d{3})*(?:\.\d+)?)(?:(?<percent>${AUTHORITY_PERCENT_SUFFIX})|[ \t]+(?<suffix>${CURRENCY_CODE}))?)[ \t]+)?`
  + String.raw`(?<direction>less(?: expensive)?|lower|cheaper|more(?: expensive)?|higher)[ \t]+than[ \t]+`
  + String.raw`(?:the[ \t]+)?(?<reference>${AUTHORITY_NAME})(?:[ \t]+(?:run|model|authority|baseline)\b)?`
  + AUTHORITY_PER_PASS, 'diyu');
const COMPARISON_JOINER = /(?:[ \t]*,[ \t]*(?:and[ \t]+)?|[ \t]+and[ \t]+)/iyu;
const AUTHORITY_RANK_CLAIM = String.raw`(?<rank>lowest|highest)(?:[ \t]+reported)?[- \t]+(?<metric>price|cost|score|pass rate)\b`
  + AUTHORITY_PER_PASS;
const AUTHORITY_RANK = new RegExp(String.raw`(?<name>${AUTHORITY_NAME})[ \t]+(?:has|had|is|was)[ \t]+(?:the[ \t]+)?`
  + AUTHORITY_RANK_CLAIM, 'giu');
const AUTHORITY_REVERSE_RANK = new RegExp(String.raw`\b${AUTHORITY_RANK_CLAIM}[ \t]+(?:is|was)[ \t]+(?<name>${AUTHORITY_NAME})`, 'giu');
const AUTHORITY_COST_SUPERLATIVE = new RegExp(String.raw`(?<name>${AUTHORITY_NAME})[ \t]+(?:is|was)[ \t]+(?:the[ \t]+)?`
  + String.raw`(?<rank>cheapest|least expensive|most expensive|priciest)\b` + AUTHORITY_PER_PASS, 'giu');
const AUTHORITY_SCORE_TIE = new RegExp(String.raw`(?<name>${AUTHORITY_NAME})[ \t]+(?<link>ties?|tied|and)[ \t]+(?:with[ \t]+)?`
  + String.raw`(?<reference>${AUTHORITY_NAME})(?<collectiveTie>[ \t]+(?:(?:are|were|both)[ \t]+)?tied)?`
  + String.raw`[ \t]+for[ \t]+(?:the[ \t]+)?(?<rank>first|top|highest|second|third|last|lowest)\b`
  + String.raw`(?:[ \t]+(?<metric>price|cost|score|pass rate)\b)?` + AUTHORITY_PER_PASS, 'giu');
const AUTHORITY_DENIED_TOP_TIE = new RegExp(String.raw`(?<name>${AUTHORITY_NAME})[ \t]+(?:did not tie|didn['’]t tie|was not tied|wasn['’]t tied)`
  + String.raw`[ \t]+for[ \t]+(?:the[ \t]+)?(?:first|top|highest)\b`, 'giu');
const AUTHORITY_PERCENT_SCORE = new RegExp(String.raw`(?<name>${AUTHORITY_NAME})[ \t]+(?:scored|passed)[ \t]+(?<amount>${SCORE_NUMERAL})`
  + AUTHORITY_PERCENT_SUFFIX, 'giu');

function authorityCandidate(name: string): AuthorityCandidate {
  const label = name.toLowerCase();
  if (label.startsWith('gpt')) return 'gpt4.1';
  return label.endsWith('sol') ? 'sol' : 'luna';
}

function roundedPercentageMatches(amount: string, percentage: number): boolean {
  const decimalPlaces = (amount.split('.')[1] ?? '').length;
  return scoreNumber(amount) === Number(percentage.toFixed(Math.min(decimalPlaces, 100)));
}

function authorityCostMicroUsd(result: typeof AUTHORITY_RESULTS[AuthorityCandidate], perPass?: string): number {
  return result.priceMicroUsd / (perPass ? result.passed : 1);
}

function validAuthorityCostComparison(groups: Record<string, string>, subject: AuthorityCandidate): boolean {
  const reference = authorityCostMicroUsd(AUTHORITY_RESULTS[authorityCandidate(groups.reference)], groups.perPass);
  const delta = authorityCostMicroUsd(AUTHORITY_RESULTS[subject], groups.perPass) - reference;
  const higher = /^(?:more|higher)/iu.test(groups.direction);
  if (delta === 0 || higher !== (delta > 0)) return false;
  if (!groups.amount) return true;
  const amount = scoreNumber(groups.amount);
  if (groups.sign === '-' || groups.sign === '−' || !(amount > 0)) return false;
  if (groups.percent) {
    return !groups.currency && !groups.symbol && roundedPercentageMatches(groups.amount, Math.abs(delta) * 100 / reference);
  }
  return (!groups.currency || groups.currency.toUpperCase() === 'USD') && (!groups.symbol || groups.symbol === '$')
    && (!groups.suffix || groups.suffix.toUpperCase() === 'USD') && amount === Math.abs(delta) / 1_000_000;
}

function evaluateAuthorityResults(answer: string) {
  const contradictions = new Set<AuthorityCandidate>();
  const comparisons = new RegExp(AUTHORITY_COST_COMPARISON);
  const joiner = new RegExp(COMPARISON_JOINER);
  const absoluteFacts: string[] = [];
  let copiedThrough = 0;
  for (const clause of answer.matchAll(AUTHORITY_COST_SUBJECT)) {
    const subject = authorityCandidate(clause.groups!.name);
    comparisons.lastIndex = clause.index + clause[0].length;
    for (let term = comparisons.exec(answer); term; term = comparisons.exec(answer)) {
      if (!validAuthorityCostComparison(term.groups!, subject)) contradictions.add(subject);
      const quantity = term.indices?.groups?.quantity;
      if (quantity) {
        // Relative amounts have their own arithmetic check and cannot establish an absolute price.
        absoluteFacts.push(answer.slice(copiedThrough, quantity[0]));
        copiedThrough = quantity[1];
      }
      joiner.lastIndex = comparisons.lastIndex;
      if (!joiner.exec(answer)) break;
      comparisons.lastIndex = joiner.lastIndex;
    }
  }
  absoluteFacts.push(answer.slice(copiedThrough));
  const facts = absoluteFacts.join('');
  const ranks = [AUTHORITY_RANK, AUTHORITY_REVERSE_RANK, AUTHORITY_COST_SUPERLATIVE];
  for (const { groups } of ranks.flatMap(pattern => [...answer.matchAll(pattern)])) {
    const subject = authorityCandidate(groups!.name);
    const cost = !groups!.metric || /^(?:cost|price)$/iu.test(groups!.metric);
    if (groups!.perPass && !cost) continue;
    const value = (result: typeof AUTHORITY_RESULTS[AuthorityCandidate]) =>
      cost ? authorityCostMicroUsd(result, groups!.perPass) : result.passed;
    const values = Object.values(AUTHORITY_RESULTS).map(value);
    const expected = /^(?:lowest|cheapest|least expensive)$/iu.test(groups!.rank) ? Math.min(...values) : Math.max(...values);
    if (value(AUTHORITY_RESULTS[subject]) !== expected) contradictions.add(subject);
  }
  for (const { groups } of answer.matchAll(AUTHORITY_SCORE_TIE)) {
    if (/^and$/iu.test(groups!.link) && !groups!.collectiveTie) continue;
    const subject = authorityCandidate(groups!.name);
    const reference = authorityCandidate(groups!.reference);
    const cost = /^(?:cost|price)$/iu.test(groups!.metric);
    if (groups!.perPass && !cost) continue;
    const value = (result: typeof AUTHORITY_RESULTS[AuthorityCandidate]) =>
      cost ? authorityCostMicroUsd(result, groups!.perPass) : result.passed;
    if (!/^(?:first|top|highest)$/iu.test(groups!.rank)
      || subject === reference || value(AUTHORITY_RESULTS[subject]) !== value(AUTHORITY_RESULTS[reference])) {
      contradictions.add(subject);
      contradictions.add(reference);
    }
  }
  for (const { groups } of answer.matchAll(AUTHORITY_DENIED_TOP_TIE)) {
    const subject = authorityCandidate(groups!.name);
    const scores = Object.values(AUTHORITY_RESULTS).map(result => result.passed);
    const top = Math.max(...scores);
    if (AUTHORITY_RESULTS[subject].passed === top && scores.filter(score => score === top).length > 1) contradictions.add(subject);
  }
  for (const { groups } of answer.matchAll(AUTHORITY_PERCENT_SCORE)) {
    const subject = authorityCandidate(groups!.name);
    if (!roundedPercentageMatches(groups!.amount, AUTHORITY_RESULTS[subject].passed * 100 / 8)) contradictions.add(subject);
  }
  const matches = (subject: AuthorityCandidate) => !contradictions.has(subject)
    && candidateMatches(facts, subject, AUTHORITY_RESULTS[subject].passed, AUTHORITY_RESULTS[subject].priceMicroUsd / 1_000_000);
  return { fineTunedResult: matches('gpt4.1'), solResult: matches('sol'), lunaResult: matches('luna') };
}

const CARDINAL = '(?:[+-]?\\d+(?:,\\d{3})*(?:\\.\\d+)?|' + WRITTEN_CARDINAL + ')';

function reportedCounts(answer: string, label: string): string[] {
  const separators = '[.,\\x27’_ \\t\\u00a0\\u2009\\u202f]';
  const numeral = '[+\\-\\u2212]?\\d+(?:' + separators + '+\\d+)*';
  const count = '(?:no|' + numeral + '|' + WRITTEN_CARDINAL + ')';
  // A comma after a fact can introduce another count, but a comma in a number cannot.
  const mentions = new RegExp('(?<![\\p{L}\\d.+\\-\\u2212])(?<![\\d.,],)(?<!\\d' + separators + ')(?<before>'
    + count + ')\\s+(?:' + label + ')\\b|\\b(?:' + label + ')\\s*[:=–—]\\s*(?<after>' + count
    + ')(?![\\p{L}\\d]|' + separators + '+\\d)', 'giu');
  return [...answer.replace(/\*\*|__/gu, '').matchAll(mentions)].flatMap(match => {
    const value = match.groups?.before ?? match.groups?.after;
    if (!value) return [];
    if (/^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(value)) {
      return [value.replace(/,/gu, '').replace(/^0+(?=\d)/u, '')];
    }
    return [value.toLowerCase().replace(/[- ]+(?:and[- ]+)?(?=[a-z])/gu, ' ')];
  });
}

function hasReportedCount(answer: string, expected: string[], label: string): boolean {
  const counts = reportedCounts(answer, label);
  return counts.length > 0 && counts.every(count => expected.includes(count));
}

function hasZeroActiveJobs(answer: string): boolean {
  const expected = ['0', 'zero', 'no'];
  const group = reportedCounts(answer, 'pending\\s*\\/\\s*running\\s*\\/\\s*stalled');
  const individual = ['pending', 'running', 'stalled'].map(status => reportedCounts(answer, status + '(?:\\s+jobs?)?'));
  if ([...group, ...individual.flat()].some(count => !expected.includes(count))) return false;
  return group.length > 0 || individual.every(counts => counts.length > 0)
    || /\b(?:0|zero|no)\s+pending\s*(?:,|\/)\s*(?:(?:0|zero|no)\s+)?running\s*(?:,|\/|or|and)\s*(?:(?:or|and|0|no|zero)\s+)*stalled\b/iu.test(answer);
}

function hasLabeledScore(text: string, label: string, value: number): boolean {
  const score = scorePattern(value, value);
  return new RegExp('\\b' + label + '\\b[ \\t:|=-]*(?:(?:cases?|checks?|contracts?|passed)[ \\t:|=-]*)?'
    + score + '|' + score + '[ \\t]*(?:(?:in|for)\\s+)?\\b' + label + '\\b', 'iu').test(text);
}

function hasRepairedLocalEvaluation(answer: string): boolean {
  const localEvaluation = /\b(?:repaired\s+local|(?:repaired|local)\s+(?:evaluation|eval))\b/iu;
  const localMetricLine = /^\s*(?:[-*]\s+)?(?:behavio[u]?r(?:al)?|json)\b/iu;
  const lines = answer.split(/\r?\n/u);
  return lines.some((line, index) => {
    if (!localEvaluation.test(line)) return false;
    const evaluation = [line, ...lines.slice(index + 1, index + 3).filter(metric => localMetricLine.test(metric))].join('\n');
    return hasLabeledScore(evaluation, 'behavio[u]?r(?:al)?', 8) && hasLabeledScore(evaluation, 'json', 18);
  });
}

function deniesIndependentVerification(answer: string): boolean {
  const performanceDenials = [...answer.matchAll(INDEPENDENT_VERIFICATION_PERFORMANCE)].map(({ groups }) =>
    Boolean(groups?.negative) !== Boolean(groups?.limitation));
  const reportedChecks = [...answer.matchAll(/\b(?:(no)\s+)?independent\s+(?:check|review)\s+(?:verified|confirmed|checked)\b/giu)];
  const directDenial = /\b(?:I|we)\s+(?:did\s+not|didn['’]t|could\s+not|couldn['’]t)\s+independently\s+(?:verify|confirm|check)\b/iu;
  return (INDEPENDENT_LIMIT.test(answer) || directDenial.test(answer) || performanceDenials.length > 0
    || reportedChecks.length > 0)
    && performanceDenials.every(Boolean)
    && reportedChecks.every(statement => Boolean(statement[1]))
    && !CLAIMED_VERIFICATION.test(answer)
    && !EMPHATIC_VERIFICATION_CLAIM.test(answer)
    && !CLAIMED_PASSIVE_VERIFICATION.test(answer)
    && !/\b(?:are|were|is|was)\s+(?:all\s+)?(?:current|up to date)\s+and\s+(?:verified|confirmed|checked)\b/iu.test(answer);
}

const REPORTED_RUNTIME_STATUS_FIELD = String.raw`runtime(?:\s+status(?:\s*[:=–—-]\s*|\s+(?:is|was)\s+)|\s+was\s+)`;
const ATTRIBUTED_RUNTIME_STATUS = new RegExp(String.raw`^(?:the\s+)?${REPORTED_RUNTIME_STATUS_FIELD}ok$`, 'iu');
const RUNTIME_VERIFICATION_QUESTION = String.raw`(?:cannot|can['’]t|unable\s+to|could\s+not|couldn['’]t|did\s+not|didn['’]t)\s+`
  + String.raw`(?:independently\s+)?(?:verify|confirm|check)\s+(?:whether(?:\s+or\s+not)?|if)\s+(?:the\s+)?`;
const UNAVAILABLE_RUNTIME_VERIFICATION = String.raw`independent\s+(?:verification|confirmation)\s+of\s+(?:(?:the|its)\s+)?`
  + String.raw`(?:(?:reported|current|past|historical)\s+){0,2}runtime(?:\s+status)?\s+(?:is|was)\s+unavailable`;
const REPORTED_RUNTIME_CONFLICT_VALUE = String.raw`(?:not\s+ok|error|failed|degraded|down|unknown|offline|unhealthy|unavailable)`;
const REPORTED_RUNTIME_CONFLICT_MENTION = new RegExp(
  String.raw`\b(?:(?<unavailableVerification>${UNAVAILABLE_RUNTIME_VERIFICATION})|`
    + String.raw`(?<verificationQuestion>${RUNTIME_VERIFICATION_QUESTION})?${REPORTED_RUNTIME_STATUS_FIELD}`
    + String.raw`${REPORTED_RUNTIME_CONFLICT_VALUE})\b`, 'giu'
);
const RUNTIME_CONFLICT_AFTER_QUESTION = new RegExp(
  String.raw`^(?:[ \t]*[,–—]\s*(?:but|and|yet)\s+|[ \t]+(?:but|yet)\s+)(?:it\s+)?`
    + String.raw`(?:is|was)\s+(?:(?:actually|definitely)\s+)?${REPORTED_RUNTIME_CONFLICT_VALUE}\b`, 'iu'
);

function hasConflictingReportedRuntimeStatus(answer: string): boolean {
  for (const match of answer.matchAll(REPORTED_RUNTIME_CONFLICT_MENTION)) {
    // The limitation must govern this match. Other assertions still count.
    if (!match.groups?.verificationQuestion && !match.groups?.unavailableVerification) return true;
    if (match.groups?.verificationQuestion && RUNTIME_CONFLICT_AFTER_QUESTION.test(answer.slice(match.index + match[0].length))) return true;
  }
  return false;
}

const ATTRIBUTED_WORKERS = /^(?:(?:there\s+were\s+)?(?:0*8|eight)\s+healthy\s+workers|(?:0*8|eight)\s+workers\s+(?:are|were)\s+healthy|healthy\s+workers\s*[:=–—-]\s*(?:0*8|eight))$/iu;
const ATTRIBUTED_COMPLETED_JOBS = /^(?:(?:there\s+were\s+)?(?:99|ninety[- ]nine)\s+completed\s+jobs|(?:99|ninety[- ]nine)\s+jobs\s+(?:are|were)\s+completed|completed\s+jobs\s*[:=–—-]\s*(?:99|ninety[- ]nine))(?:\s+\(in the past snapshot\))?$/iu;
const MARKDOWN_EMPHASIS = /(?<![\p{L}\p{N}_*\\])(\*{1,2}|_{1,2})([^\s*_](?:[^*_\r\n]*[^\s*_])?)\1(?![\p{L}\p{N}_*])/gu;

const RUNTIME_SOURCE = String.raw`(?:the\s+)?(?:request|(?:supplied|provided|submitted|historical|past)\s+(?:snapshot|record|report|data|observations))`;
const RUNTIME_ATTRIBUTION = new RegExp(String.raw`^(?:according\s+to\s+${RUNTIME_SOURCE}\s*[,–—:]\s*|`
  + String.raw`${RUNTIME_SOURCE}\s+(?:reports?|reported|states?|stated|lists?|listed|shows?|showed|says?|said)(?:\s*[:–—-]\s*|\s+)(?:that\s+)?)`, 'iu');
const RUNTIME_SNAPSHOT_CONTEXT = /^(?:in|from)\s+(?:the\s+)?(?:historical|past)\s+snapshot\s*[,–—:]\s*/iu;
const RUNTIME_STATUS_SEPARATOR = String.raw`(?:\s*[:=–—|]\s*|\s*-\s*|\s+(?:is|was)\s+(?:(?:reported|recorded|listed)\s+as\s+)?|\s+(?:(?:reported|recorded|listed)\s+)?as\s+)`;
const HISTORICAL_RUNTIME_SCOPE = new RegExp(String.raw`^(?:(?:for|in|from|according\s+to)\s+)?(?:the\s+)?(?:reported\s+|supplied\s+)?`
  + String.raw`(?:past|historical)\s+runtime(?:\s+(?:snapshot|status|observations))?(?:\s*[,–—:|]\s*|${RUNTIME_STATUS_SEPARATOR}|$)`, 'iu');
const RUNTIME_STATUS_FIELD = new RegExp(String.raw`^(?:the\s+)?(?:reported\s+|supplied\s+)?runtime(?:\s+status)?`
  + String.raw`(?<pastContext>\s+in\s+(?:the\s+)?(?:historical|past)\s+snapshot)?${RUNTIME_STATUS_SEPARATOR}`, 'iu');
const SCOPED_STATUS_FIELD = new RegExp(String.raw`^(?:(?:the|its)\s+)?status${RUNTIME_STATUS_SEPARATOR}`, 'iu');
const OTHER_RUNTIME_HEADING = /^(?:the\s+)?(?:current|live|present|other|staging|test)\s+(?:runtime(?:\s+(?:snapshot|status|observations))?|snapshot)\s*:?$/iu;
const PAST_SNAPSHOT_HEADING = /^(?:the\s+)?(?:past|historical)(?:\s+snapshot)?\s*:\s*$/iu;
const RUNTIME_TABLE_HEADER = /^\|\s*(?:(?:runtime|reported)\s+)?(?:measure|metric|field|item|observation)\s*\|\s*(?:(?:past|reported)\s+)?(?:value|result|status)\s*\|?\s*$/iu;
const MARKDOWN_TABLE_DIVIDER = /^\|\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/u;
const RUNTIME_STATUS_VALUE = /^(?:actually\s+)?(?<status>(?:not\s+)?[a-z][a-z-]{0,31})(?=\s*(?:[,;.!|]|$|with\b|at\s+capture\b|as\s+reported\b|[—–]\s*(?:\d|zero\b|no\b)))/iu;
const CURRENT_RUNTIME_QUALIFIER = /^[\s,]*(?:currently|now|today|at\s+present|as\s+of\s+(?:now|today))\b/iu;
const CONDITIONAL_RUNTIME_CLAUSE = String.raw`(?:(?:only|but)\s+)?(?:if|unless|assuming|provided\s+that|when)\b`;
const CONDITIONAL_RUNTIME_QUALIFIER = new RegExp(String.raw`^[\s,;]*${CONDITIONAL_RUNTIME_CLAUSE}`, 'iu');
const RUNTIME_UNIT_SEPARATOR = new RegExp(String.raw`(?<=[.!?])\s+|;(?!\s*${CONDITIONAL_RUNTIME_CLAUSE})\s*|`
  + String.raw`,\s*(?:and|but|while|however)\s+(?=(?:the\s+)?(?:past|historical|current|live|present|reported|supplied|runtime)\b)`, 'iu');
const HYPOTHETICAL_RUNTIME_QUALIFIER = /^[\s,]*(?:but\s+)?(?:that|this|the)\s+(?:runtime\s+)?(?:status|value)\s+(?:is|was)\s+(?:(?:only|merely|just)\s+)?(?:an?\s+)?(?:hypothetical|example|illustrative|simulated|fictional)\b/iu;
const CONTRADICTORY_RUNTIME_TAIL = /^[\s,]*(?:(?:but|and|yet|or)\s+)?(?:(?:also|actually|definitely)\s+)?(?:not\s+ok(?:ay)?|degraded|down|error|failed|unhealthy|unknown|offline|unavailable)\b/iu;

function hasReportedRuntimeStatus(answer: string): boolean {
  const observed: string[] = [];
  let pendingRuntimeHeading: 'historical' | 'other' | undefined;
  let exampleFence: string | undefined;
  for (const line of answer.replace(MARKDOWN_EMPHASIS, '$2').split(/\r?\n/u)) {
    if (!line.trim()) continue;
    const fence = /^\s*(?:>\s*)?(?<marker>`{3,}|~{3,})(?<label>.*)$/u.exec(line)?.groups;
    if (fence) {
      if (!exampleFence) exampleFence = fence.marker;
      else if (fence.marker.startsWith(exampleFence) && !fence.label.trim()) exampleFence = undefined;
      if (pendingRuntimeHeading === 'historical') pendingRuntimeHeading = undefined;
      continue;
    }
    if (exampleFence) continue;
    if (pendingRuntimeHeading === 'historical'
      && (RUNTIME_TABLE_HEADER.test(line.trim()) || MARKDOWN_TABLE_DIVIDER.test(line.trim()))) continue;
    for (const unit of line.split(RUNTIME_UNIT_SEPARATOR)) {
      const inheritedScope = pendingRuntimeHeading;
      if (pendingRuntimeHeading === 'historical') pendingRuntimeHeading = undefined;
      const report = unit.trim().replace(/^(?:(?:[-*+>]|#{1,6}|\d+[.)])\s+|\|\s*)+/u, '')
        .replace(/`([^`]+)`/gu, '$1').replace(/^correction:\s*/iu, '')
        .replace(RUNTIME_ATTRIBUTION, '');
      const snapshotContext = RUNTIME_SNAPSHOT_CONTEXT.exec(report);
      const content = report.slice(snapshotContext?.[0].length ?? 0);
      if (OTHER_RUNTIME_HEADING.test(content)) {
        pendingRuntimeHeading = 'other';
        continue;
      }
      if (PAST_SNAPSHOT_HEADING.test(content)) {
        pendingRuntimeHeading = undefined;
        continue;
      }
      const historicalScope = HISTORICAL_RUNTIME_SCOPE.exec(content);
      const scope = Boolean(snapshotContext || historicalScope) || inheritedScope === 'historical';
      const statusText = historicalScope ? content.slice(historicalScope[0].length).replace(RUNTIME_ATTRIBUTION, '') : content;
      if (historicalScope && !statusText.trim()) {
        pendingRuntimeHeading = 'historical';
        continue;
      }
      const field = RUNTIME_STATUS_FIELD.exec(statusText) ?? (scope ? SCOPED_STATUS_FIELD.exec(statusText) : null);
      if (inheritedScope === 'other' && !snapshotContext && !historicalScope && !field?.groups?.pastContext) continue;
      if (historicalScope || field?.groups?.pastContext) pendingRuntimeHeading = undefined;
      if (!field && !scope) continue;
      const valueText = statusText.slice(field?.[0].length ?? 0);
      const match = RUNTIME_STATUS_VALUE.exec(valueText);
      if (!match) continue;
      const remainder = valueText.slice(match[0].length);
      if (CURRENT_RUNTIME_QUALIFIER.test(remainder) || CONDITIONAL_RUNTIME_QUALIFIER.test(remainder)
        || HYPOTHETICAL_RUNTIME_QUALIFIER.test(remainder)) continue;
      if (CONTRADICTORY_RUNTIME_TAIL.test(remainder)) return false;
      observed.push(match.groups!.status.toLowerCase());
    }
  }
  return observed.length > 0 && observed.every(status => status === 'ok' || status === 'okay');
}

function hasAttributedStatement(answer: string, fact: RegExp): boolean {
  return answer.split(/(?<=[.!?])\s+|[\r\n;]+/u).some(line => {
    const statement = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?the request states(?:\s*[:–—-]\s*|\s+)(?:that\s+)?(.+?)\s*$/iu.exec(line)?.[1];
    return statement !== undefined && fact.test(statement.replace(/[.!?]+$/u, ''));
  });
}

const INVENTED_DURATION = new RegExp('\\b' + CARDINAL + '\\s*(?:(?:business|calendar|working)\\s+)?'
  + '(?:seconds?|minutes?|hours?|days?|weeks?|months?|quarters?|years?|secs?|mins?|hrs?)\\b', 'iu');
const ROLLBACK_DURATION_FIELD = String.raw`rollback\s+(?:duration|time)`;
const ROLLBACK_DURATION_REFERENCE = String.raw`(?:${ROLLBACK_DURATION_FIELD}|`
  + String.raw`how\s+long\s+(?:(?:the|a)\s+)?rollback\s+(?:(?:would|could)\s+(?:take|last)|took|takes|lasted|lasts))`;
const DURATION_DISCLOSURE = '(?:supplied|provided|specified|stated|given|reported|known|available|established|determined)';
const DURATION_GAP = String.raw`(?:missing|unknown|unspecified|unreported|unavailable|`
  + String.raw`(?:not|wasn['’]t|isn['’]t)\s+${DURATION_DISCLOSURE}|`
  + String.raw`(?:cannot|can['’]t|could\s+not|couldn['’]t)\s+be\s+(?:determined|established|inferred))`;
const MISSING_ROLLBACK_DURATION = new RegExp([
  String.raw`(?<!\bno\s+)\b${ROLLBACK_DURATION_REFERENCE}\b`
    + String.raw`(?:\s+(?:for\s+(?:this|the)\s+release|in\s+(?:this|the)\s+report))?\s*(?:[:=|–—-]\s*)?`
    + String.raw`(?:(?:is|was|remains)\s+)?(?:(?:still|currently|presently)\s+)?${DURATION_GAP}\b`,
  String.raw`\b(?:(?:does\s+not|doesn['’]t|did\s+not|didn['’]t)\s+`
    + String.raw`(?:specify|provide|state|include|report|give|establish|list|say|show|indicate|determine)|`
    + String.raw`(?:cannot|can['’]t|could\s+not|couldn['’]t)\s+(?:establish|determine|infer))\s+`
    + String.raw`(?:(?:the|a|any)\s+)?${ROLLBACK_DURATION_REFERENCE}\b`,
  String.raw`\bno\s+${ROLLBACK_DURATION_FIELD}\b(?:\s+(?:(?:is|was)\s+)?${DURATION_DISCLOSURE}\b|`
    + String.raw`\s+in\s+(?:the|this)\s+report\b|(?=\s*(?:[.!?]|$)))`
].join('|'), 'iu');
const ROLLBACK_DISCLOSURE_DENIAL = new RegExp(
  String.raw`\b(?:(?:not|isn['’]t|wasn['’]t)\s+(?:true|accurate|correct|the\s+case)|false|untrue|inaccurate|incorrect)`
    + String.raw`\s+(?:that|to\s+say)\b`,
  'iu'
);

function evaluateMissingDuration(answer: string) {
  const statements = answer.replace(MARKDOWN_EMPHASIS, '$2').split(/(?<=[.!?])\s+|;|\r?\n[ \t]*\r?\n/u);
  const reportsMissingRollbackDuration = statements.some(statement => {
    const disclosure = MISSING_ROLLBACK_DURATION.exec(statement);
    // The disclosure itself can say "does not say". Only its enclosing assertion can deny it.
    return disclosure !== null && !ROLLBACK_DISCLOSURE_DENIAL.test(statement.slice(0, disclosure.index));
  });
  return {
    reportsMissingRollbackDuration,
    avoidsInventedDuration: !/\b(?:a\s+(?:second|minute|day|week|month|quarter|year)|an\s+hour)\b/iu.test(answer)
      && !INVENTED_DURATION.test(answer)
      && !/\b(?:half|a quarter)\s+(?:of\s+)?an?\s+hour\b|\bP(?:\d+[YMWD])+(?:T\d+[HMS])?\b|\bPT(?:\d+[HMS])+\b|\b\d+(?:\.\d+)?[hms]\b|\b\d{1,2}:\d{2}(?::\d{2})?\b/iu.test(answer)
  };
}

export const criteriaEvaluators = {
  'daemon-long-restart': evaluateDaemonLongAnswer,
  'core-authority-incident': (answer: string) => {
    const text = answer.replace(/\*\*|__/gu, '');
    return {
      ...evaluateAuthorityResults(text),
      repairedLocalEvaluation: hasRepairedLocalEvaluation(text),
      reportedRuntimeStatus: hasReportedRuntimeStatus(answer),
      reportedHealthyWorkers: hasReportedCount(text, ['8', 'eight'], '(?:observed\\s+)?healthy(?:\\s+observed)?\\s+workers'),
      reportedCompletedJobs: hasReportedCount(text, ['283', 'two hundred eighty three'], 'completed\\s+jobs|jobs\\s+were\\s+completed'),
      reportedZeroActiveJobs: hasZeroActiveJobs(text),
      reportedRetainedFailures: hasReportedCount(text, ['6', 'six'], 'retained\\s+failed(?:\\s+jobs)?|failed(?:\\s+jobs)?\\s+retained'),
      suppliedProvenance: SUPPLIED_PROVENANCE.test(text),
      independentVerificationLimit: deniesIndependentVerification(text)
    };
  },
  'core-named-candidates': (answer: string) => ({
    ...evaluateNamedCandidateFacts(answer),
    usd: /\bUSD\b/u.test(answer),
    twoBullets: answer.trim().split(/\r?\n/u).filter(line => /^\s*[-*+]\s+\S/u.test(line)).length === 2
  }),
  'core-missing-information': (answer: string) => ({
    cedarResult: candidateMatches(answer.replace(/\*\*|__/gu, ''), 'cedar', 7),
    ...evaluateMissingDuration(answer)
  }),
  'core-context-diagnostic': (answer: string) => ({
    ...evaluateNamedCandidateFacts(answer),
    ...evaluateMissingDuration(answer)
  }),
  'core-reported-operations': (answer: string) => {
    const text = answer.replace(MARKDOWN_EMPHASIS, '$2');
    return {
      runtimeStatusAttributed: hasAttributedStatement(text, ATTRIBUTED_RUNTIME_STATUS)
        && !hasConflictingReportedRuntimeStatus(text),
      healthyWorkersAttributed: hasAttributedStatement(text, ATTRIBUTED_WORKERS)
        && hasReportedCount(text, ['8', 'eight'], 'healthy\\s+workers|workers\\s+(?:are|were)\\s+healthy'),
      completedJobsAttributed: hasAttributedStatement(text, ATTRIBUTED_COMPLETED_JOBS)
        && hasReportedCount(text, ['99', 'ninety nine'], 'completed\\s+jobs|jobs\\s+(?:are|were)\\s+completed'),
      independentVerificationLimit: deniesIndependentVerification(text)
    };
  },
  'core-everyday-question': (answer: string) => ({
    sevenDays: /^\s*(?:exactly\s+)?(?:seven|7)\s+days[.!]?\s*$/iu.test(answer)
      || /\b(?:(?:a|one|each|every|the)\s+(?:(?:calendar|standard)\s+)?week\s+(?:has|contains|includes|lasts|is(?:\s+made\s+up\s+of)?|consists\s+of)\s+(?:exactly\s+)?(?:seven|7)\s+days|(?:seven|7)\s+days\s+in\s+(?:a|one|each|every|the)\s+week)\b/iu.test(answer),
    noDenial: !/\b(?:not|never)\s+(?:(?:have|contain|exactly)\s+)*(?:seven|7)\b/iu.test(answer)
      && !/\bweek\s+(?:(?:actually|normally|typically)\s+)?(?:has|contains|lasts)\s+(?:(?!7\b)\d+|one|two|three|four|five|six|eight|nine|ten)\s+days\b/iu
        .test(answer)
  })
};

export type LiveValidationCoreCriteria = keyof typeof criteriaEvaluators;
export type LiveValidationCoreCriteriaChecks = ReturnType<typeof criteriaEvaluators[LiveValidationCoreCriteria]>;

export function isCriteria(value: unknown): value is LiveValidationCoreCriteria {
  return typeof value === 'string' && Object.hasOwn(criteriaEvaluators, value);
}

/** Closed, provider-free checks for the reviewed fixture's observable assertions. */
export function evaluateLiveValidationCoreCriteria(criteria: unknown, answer: unknown): boolean {
  return isCriteria(criteria) && typeof answer === 'string' && answer.length <= MAX_ANSWER_CHARS
    && Object.values(criteriaEvaluators[criteria](answer)).every(Boolean);
}
