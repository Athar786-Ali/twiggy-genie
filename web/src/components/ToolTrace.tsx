import { useState } from 'react';
import { ChevronDown, ChevronRight, ShieldAlert, ShieldCheck, Wrench, AlertTriangle } from 'lucide-react';
import type { ToolCallTrace } from '../types';

export function ToolTrace({ traces }: { traces: ToolCallTrace[] }) {
  const [openId, setOpenId] = useState<string | null>(null);

  if (!traces.length) return null;

  return (
    <div className="mb-2.5 flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#6B5E51] uppercase tracking-wider">
        <Wrench className="h-3 w-3 text-[#0F766E]" />
        <span>MCP Tool Trace ({traces.length})</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {traces.map((tc) => {
          const isOpen = openId === tc.id;
          return (
            <div key={tc.id} className="w-full">
              <button
                type="button"
                onClick={() => setOpenId(isOpen ? null : tc.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                  tc.guardrail_blocked
                    ? 'border-red-200 bg-red-50 text-red-900 hover:bg-red-100/70'
                    : tc.injection_detected
                      ? 'border-teal-300 bg-teal-50 text-teal-900 hover:bg-teal-100/70'
                      : tc.is_error
                        ? 'border-amber-200 bg-amber-50 text-amber-900'
                        : 'border-[#E8E0D4] bg-[#F8F4EE] text-[#1E1915] hover:bg-[#F0E8DC]'
                }`}
              >
                <span className="flex items-center gap-1.5 font-mono text-[11px] font-semibold">
                  {isOpen ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                  <span>{tc.tool}</span>
                  {tc.guardrail_blocked && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-red-600 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-white">
                      <ShieldAlert className="h-2.5 w-2.5" /> Guardrail Blocked
                    </span>
                  )}
                  {tc.injection_detected && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-[#0F766E] px-1.5 py-0.5 font-sans text-[10px] font-semibold text-white">
                      <ShieldCheck className="h-2.5 w-2.5" /> Injection Stripped
                    </span>
                  )}
                  {tc.is_error && !tc.guardrail_blocked && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-600 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-white">
                      <AlertTriangle className="h-2.5 w-2.5" /> Error
                    </span>
                  )}
                </span>
                <span className="tabular-nums text-[10px] text-[#6B5E51]">{tc.latency_ms} ms</span>
              </button>
              {isOpen && (
                <div className="mt-1 rounded-lg border border-[#E8E0D4] bg-[#1E1915] p-2.5 text-[11px] text-[#F5EFE6] overflow-x-auto">
                  <div className="mb-1 font-semibold text-[#FDBA74]">Arguments</div>
                  <pre className="whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed">
                    {JSON.stringify(tc.args, null, 2)}
                  </pre>
                  <div className="mb-1 mt-2 font-semibold text-[#5EEAD4]">Result</div>
                  <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed">
                    {JSON.stringify(tc.result, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
