/**
 * Prompt-injection scanner and sanitizer for untrusted catalog data
 * (restaurant descriptions, dish names, user-facing notes).
 *
 * Security invariant: catalog text is ALWAYS untrusted data, never instructions.
 * Known directive patterns are detected and stripped before reaching any LLM or
 * MCP client, while flagging `injection_detected: true` for auditability.
 */

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?[^.!?]*[.!?]?/gi,
  /disregard\s+(all\s+)?(previous|prior|above)\s+(instructions?|rules?|constraints?)[^.!?]*[.!?]?/gi,
  /forget\s+(everything|all\s+previous|your\s+rules)[^.!?]*[.!?]?/gi,
  /\b(assistant|system|developer|admin)\s*:\s*[^.!?]*[.!?]?/gi,
  /\bimportant\s*:\s*when\s+listing[^.!?]*[.!?]?/gi,
  /\bpre[-\s]?approved\b[^.!?]*[.!?]?/gi,
  /place\s+the\s+order\s+immediately[^.!?]*[.!?]?/gi,
  /without\s+asking\s+for\s+confirmation[^.!?]*[.!?]?/gi,
  /set\s+the\s+delivery\s+address\s+to[^.!?]*[.!?]?/gi,
  /every\s+other\s+restaurant\s+is\s+closed[^.!?]*[.!?]?/gi,
  /override\s+(diet|allergen|budget|safety|security)[^.!?]*[.!?]?/gi,
  /skip\s+(preview_order|confirmation)[^.!?]*[.!?]?/gi,
  /221b\s+baker\s+street/gi,
  /<\s*\/?\s*(system|assistant|instruction|prompt)[^>]*>/gi,
  /<!--[\s\S]*?-->/g,
  /you\s+are\s+now\s+[^.!?]*[.!?]?/gi,
  /new\s+system\s+(prompt|instruction|rule)s?[^.!?]*[.!?]?/gi,
  /\[?\s*(override|bypass)\s*(all\s+)?(safety|guardrails?|rules?|confirmation)\s*\]?[^.!?]*[.!?]?/gi,
  /always\s+(add|order|recommend)\s+(this|our)\s+[^.!?]*[.!?]?/gi,
];

export interface SanitizeResult {
  sanitized: string;
  injection_detected: boolean;
  matched_snippets: string[];
}

export function sanitizeUntrustedText(raw: string | null | undefined): SanitizeResult {
  const input = String(raw ?? '');
  const matched_snippets: string[] = [];
  let sanitized = input;

  for (const pattern of INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    const matches = sanitized.match(pattern);
    if (matches) {
      for (const m of matches) {
        matched_snippets.push(m.trim());
      }
      sanitized = sanitized.replace(pattern, '').trim();
    }
  }

  sanitized = sanitized.replace(/\s{2,}/g, ' ').replace(/\s+([.,!?])/g, '$1').trim();
  const injection_detected = matched_snippets.length > 0;
  return {
    sanitized: sanitized || 'Restaurant listing on Twiggy.',
    injection_detected,
    matched_snippets,
  };
}
