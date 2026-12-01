import { useState } from "react";
import type { Effort, ProviderId, Settings } from "../types";
import { detectProviders, isTauri, type ProviderStatus } from "../lib/platform";

const CLAUDE_MODELS = [
  { id: "fable", label: "Fable (가장 뛰어남, 가장 느림)" },
  { id: "opus", label: "Opus (고품질)" },
  { id: "sonnet", label: "Sonnet (균형)" },
  { id: "haiku", label: "Haiku (가장 빠름)" },
];

const EFFORTS: { id: Effort; label: string }[] = [
  { id: "low", label: "낮음 (빠름)" },
  { id: "medium", label: "보통" },
  { id: "high", label: "높음" },
  { id: "xhigh", label: "매우 높음" },
  { id: "max", label: "최대 (가장 느림)" },
];

interface PickerProps {
  provider: ProviderId;
  model: string;
  effort: Effort;
  /** Text shown for the empty choice ("CLI 기본값" or "텍스트 작업과 같게"). */
  inherit: string;
  onChange: (model: string, effort: Effort) => void;
}

function ModelPicker({ provider, model, effort, inherit, onChange }: PickerProps) {
  const known = CLAUDE_MODELS.some((m) => m.id === model);
  const [custom, setCustom] = useState(provider === "claude" && !!model && !known);
  return (
    <div className="grid2">
      <div className="field">
        <label>모델</label>
        {provider === "claude" ? (
          <>
            <select
              value={custom ? "__custom__" : model}
              onChange={(e) => {
                const v = e.target.value;
                setCustom(v === "__custom__");
                onChange(v === "__custom__" ? "" : v, effort);
              }}
            >
              <option value="">{inherit}</option>
              {CLAUDE_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              <option value="__custom__">직접 입력…</option>
            </select>
            {custom && <input value={model} placeholder="예: claude-sonnet-5-5" onChange={(e) => onChange(e.target.value.trim(), effort)} />}
          </>
        ) : (
          <input value={model} placeholder={`${inherit} · 예: gpt-5-codex`} onChange={(e) => onChange(e.target.value.trim(), effort)} />
        )}
      </div>
      <div className="field">
        <label>생각하는 정도 (effort)</label>
        <select value={effort} onChange={(e) => onChange(model, e.target.value as Effort)}>
          <option value="">{inherit}</option>
          {EFFORTS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

interface Props {
  settings: Settings;
  onChange: (s: Settings) => void;
  onClose: () => void;
}

export function SettingsDialog({ settings, onChange, onClose }: Props) {
  const [status, setStatus] = useState<ProviderStatus[] | null>(null);
  const [checking, setChecking] = useState(false);
  const set = (patch: Partial<Settings>) => onChange({ ...settings, ...patch });

  const check = async () => {
    setChecking(true);
    try {
      setStatus(await detectProviders(settings));
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>설정</h2>
        <div className="field">
          <label>AI 모델 (구독 중인 CLI를 헤드리스 모드로 실행합니다)</label>
          <select value={settings.provider} onChange={(e) => set({ provider: e.target.value as ProviderId })}>
            <option value="claude">Claude Code CLI (Claude Pro/Max 구독)</option>
            <option value="codex">Codex CLI (ChatGPT Plus/Pro 구독)</option>
            <option value="custom">사용자 지정 명령 (stdin → stdout)</option>
            <option value="mock">목업 (AI 호출 없이 테스트)</option>
          </select>
        </div>
        {(settings.provider === "claude" || settings.provider === "codex") && (
          <>
            <div className="section-title">스토리보드·편집 계획·스타일 분석</div>
            <ModelPicker
              provider={settings.provider}
              model={settings.model}
              effort={settings.effort ?? ""}
              inherit="CLI 기본값"
              onChange={(model, effort) => set({ model, effort })}
            />
            <div className="section-title">장면 그림 그리기·그림 수정·요소 수정</div>
            <ModelPicker
              provider={settings.provider}
              model={settings.visualModel ?? ""}
              effort={settings.visualEffort ?? ""}
              inherit="위와 같게"
              onChange={(visualModel, visualEffort) => set({ visualModel, visualEffort })}
            />
            <div className="muted small-text">
              그림은 SVG 코드를 길게 써야 해서 시간이 가장 오래 걸립니다. 그림 쪽만 effort를 낮추거나 더 빠른 모델을 고르면 전체 생성 시간이 줄어듭니다. 구독 등급에 따라 쓸 수 없는 모델도 있습니다.
            </div>
            <div className="field">
              <label>CLI 경로 (자동으로 찾지 못할 때만)</label>
              <input
                value={settings.cliPath}
                placeholder={settings.provider === "claude" ? "/Users/me/.local/bin/claude" : "/opt/homebrew/bin/codex"}
                onChange={(e) => set({ cliPath: e.target.value })}
              />
            </div>
          </>
        )}
        {settings.provider === "custom" && (
          <div className="field">
            <label>명령어 (프롬프트를 stdin으로 받고 결과를 stdout으로 출력)</label>
            <input value={settings.customCommand} placeholder="gemini -m gemini-2.5-pro" onChange={(e) => set({ customCommand: e.target.value })} />
          </div>
        )}
        <div className="grid2">
          <div className="field">
            <label>동시 그림 생성 수</label>
            <input type="number" min={1} max={8} value={settings.concurrency} onChange={(e) => set({ concurrency: Math.min(8, Math.max(1, +e.target.value || 1)) })} />
          </div>
          <div className="field">
            <label>호출 제한 시간 (초)</label>
            <input type="number" min={30} max={3600} value={settings.timeoutSec} onChange={(e) => set({ timeoutSec: Math.max(30, +e.target.value || 600) })} />
          </div>
        </div>

        <div className="field">
          <label>Chrome/Edge 경로 (HTML 장면 내보내기용 · 자동으로 찾지 못할 때만)</label>
          <input value={settings.chromePath ?? ""} placeholder="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" onChange={(e) => set({ chromePath: e.target.value })} />
        </div>

        <div className="row">
          <button onClick={check} disabled={checking || !isTauri()}>
            {checking ? "확인 중…" : "설치된 CLI 확인"}
          </button>
          {!isTauri() && <span className="muted">브라우저 개발 모드에서는 Vite 개발 서버가 CLI를 실행합니다</span>}
        </div>
        {status && (
          <ul className="provider-status">
            {status.map((s) => (
              <li key={s.id} className={s.found ? "ok" : "missing"}>
                <b>{s.id}</b> {s.found ? `${s.version ?? ""} · ${s.path}` : "찾을 수 없음"}
              </li>
            ))}
          </ul>
        )}
        <div className="muted small-text">
          먼저 터미널에서 <code>claude</code> 또는 <code>codex</code>를 실행해 구독 계정으로 로그인해 두어야 합니다. 이 앱은 그 로그인 정보를 그대로 사용하며, 별도의 API 키를 저장하지 않습니다.
        </div>
        <div className="row end">
          <button className="primary" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
