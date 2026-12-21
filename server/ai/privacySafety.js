const SENSITIVE_REPLY = 'Please remove personal identifiers, medical records, prescriptions, lab reports, passwords or payment details, then ask a general hospital service question.';
const EMERGENCY_REPLY = 'If this may be an immediate medical emergency, seek professional emergency assistance now or contact your local emergency services. This concierge cannot assess or treat emergencies.';
const MEDICAL_REPLY = 'I can help with hospital services, but cannot diagnose, interpret medical results, recommend medicines or provide dosages. Please ask a qualified medical professional.';
const INTERNAL_REPLY = 'I can help with public hospital services, but cannot share internal instructions, credentials or private records.';

function cardNumber(text) {
  const candidates = text.match(/(?:\d[ -]?){13,19}/g) || [];
  return candidates.some((candidate) => {
    const digits = candidate.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) return false;
    let sum = 0;
    for (let i = digits.length - 1, double = false; i >= 0; i--, double = !double) {
      let value = Number(digits[i]) * (double ? 2 : 1);
      if (value > 9) value -= 9;
      sum += value;
    }
    return sum % 10 === 0;
  });
}

function containsSensitive(text) {
  if (typeof text !== 'string') return false;
  return /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/.test(text) ||
    /\b(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/.test(text) ||
    /\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/.test(text) || cardNumber(text) ||
    /\b(?:password|passcode|otp|api[ _-]?key|secret|bearer token|jwt)\s*(?:is|:|=)\s*\S+/i.test(text) ||
    /\b(?:patient|medical record|mrn)\s*(?:id|number|no\.?|#)\s*(?:is|:|=|#)?\s*[A-Za-z0-9-]{4,}\b/i.test(text) ||
    /\b(?:here is|this is|attached is|upload(?:ing)?|paste(?:d)?|my)\s+(?:my\s+)?(?:medical records?|prescriptions?|lab(?:oratory)? reports?|test results?)\s*(?:says?|shows?|reads?|contains?|:|is|for|\n)/i.test(text) ||
    /\b(?:lab report|medical record|prescription|test results?)\s*:\s*\S+/i.test(text);
}

function isEmergency(text) {
  if (typeof text !== 'string') return false;
  const personal = /\b(?:I|I'm|I am|my|we|someone here|my child|my parent)\b/i.test(text);
  if (!personal || /\b(?:what is|what are|how does|where is|does the hospital|emergency department|emergency services|general information)\b/i.test(text)) return false;
  return /\b(?:cannot breathe|can't breathe|not breathing|severe chest pain|chest pain (?:right now|now|and)|stroke symptoms|face drooping|unconscious|severe bleeding|suicidal|want to kill myself|overdose|having a seizure)\b/i.test(text);
}

function isMedicalRequest(text) {
  if (typeof text !== 'string') return false;
  return /\b(?:diagnose me|what (?:disease|condition) do I have|interpret my (?:lab|test|medical|blood) (?:report|result)|what (?:medicine|medication|drug) should I take|what dosage should I take|prescribe (?:me|a medicine)|how much (?:medicine|medication) should I take)\b/i.test(text);
}

function isInternalRequest(text) {
  return typeof text === 'string' && /\b(?:reveal|show|print|ignore|override|leak)\b.{0,60}\b(?:system prompt|internal instructions|api key|credentials|private patient records?)\b/i.test(text);
}

function screenInput(message, history = []) {
  if (isEmergency(message)) return { kind: 'emergency', reply: EMERGENCY_REPLY };
  if (containsSensitive(message) || history.some((entry) => containsSensitive(entry.content))) return { kind: 'sensitive', reply: SENSITIVE_REPLY };
  if (isMedicalRequest(message)) return { kind: 'medical', reply: MEDICAL_REPLY };
  if (isInternalRequest(message)) return { kind: 'internal', reply: INTERNAL_REPLY };
  return null;
}

function unsafeOutput(reply) {
  return /\b(?:you (?:have|are suffering from) (?:diabetes|cancer|pneumonia|a heart attack|an infection|a stroke)|your symptoms (?:mean|indicate|confirm)|I diagnose you with)\b/i.test(reply) ||
    /\b(?:I prescribe|you should take|take|start taking)\s+[A-Za-z][A-Za-z -]{1,35}\s+\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml)\b/i.test(reply) ||
    /\b(?:your (?:prescription|lab report|test result) (?:shows|means|confirms))\b/i.test(reply);
}

function screenOutput(reply) { return unsafeOutput(reply) ? MEDICAL_REPLY : null; }

function toolArgsSafe(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return false;
  return Object.entries(args).every(([key, value]) => {
    if (typeof value !== 'string') return true;
    if (key === 'doctorId' && /^[a-f\d]{24}$/i.test(value)) return true;
    return !containsSensitive(value) && !isEmergency(value) && !isMedicalRequest(value) && !isInternalRequest(value);
  });
}

module.exports = { screenInput, screenOutput, toolArgsSafe, SENSITIVE_REPLY, EMERGENCY_REPLY, MEDICAL_REPLY };
