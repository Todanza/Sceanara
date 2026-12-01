import { useEffect, useState } from "react";
import type { NarrationFit, Project, TtsEngine } from "../types";
import {
  audioContext,
  engineLabel,
  langCode,
  supertonicDownload,
  supertonicStatus,
  synthesizeToBuffer,
  ttsVoices,
  type DownloadProgress,
  type SupertonicStatus,
  type TtsVoice,
} from "../lib/narration";

const mb = (bytes: number) => `${Math.round(bytes / 1048576)}MB`;

const ENGINES: { id: TtsEngine; label: string; hint: string }[] = [
  { id: "none", label: "사용 안 함", hint: "자막만 넣습니다." },
  { id: "supertonic", label: "Supertonic 3 (오프라인, 무료)", hint: "인터넷 없이 이 컴퓨터에서 만듭니다. 처음 한 번 모델(약 380MB)을 내려받습니다." },
  { id: "edge", label: "Edge TTS (온라인, 무료)", hint: "Microsoft Edge의 온라인 음성을 씁니다. edge-tts를 설치해야 합니다 (pipx install edge-tts)." },
  { id: "system", label: "시스템 음성 (macOS·Windows 내장)", hint: "운영체제에 들어 있는 음성을 씁니다. 설치가 필요 없습니다." },
];

const FITS: { id: NarrationFit; label: string }[] = [
  { id: "extend", label: "음성이 길면 장면을 늘림" },
  { id: "fit", label: "장면 길이를 음성에 맞춤" },
  { id: "none", label: "장면 길이 그대로" },
];

interface Props {
  project: Project;
  update: (fn: (p: Project) => Project) => void;
  busy: boolean;
  onGenerate: () => void;
  log: (m: string, level?: "info" | "error") => void;
}

export function NarrationSettings({ project, update, busy, onGenerate, log }: Props) {
  const n = project.style.narration;
  const lang = langCode(project.style.language);
  const [voices, setVoices] = useState<TtsVoice[]>([]);
  const [voiceError, setVoiceError] = useState("");
  const [loading, setLoading] = useState(false);
  const [model, setModel] = useState<SupertonicStatus | null>(null);
  const [download, setDownload] = useState<DownloadProgress | "starting" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [previewing, setPreviewing] = useState(false);

  const set = (patch: Partial<typeof n>) =>
    update((p) => ({ ...p, style: { ...p.style, narration: { ...p.style.narration, ...patch } } }));

  useEffect(() => {
    let alive = true;
    setVoices([]);
    setVoiceError("");
    if (n.engine === "none") return;
    setLoading(true);
    ttsVoices(n.engine, lang)
      .then((list) => {
        if (!alive) return;
        setVoices(list);
        if (!list.length) setVoiceError(`${engineLabel(n.engine)}에 이 언어(${lang}) 음성이 없습니다.`);
        else if (!list.some((v) => v.id === n.voice)) set({ voice: list[0].id });
      })
      .catch((e) => alive && setVoiceError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    if (n.engine === "supertonic") supertonicStatus().then((s) => alive && setModel(s)).catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n.engine, lang]);

  const downloadModel = async () => {
    setConfirming(false);
    setDownload("starting");
    log(`Supertonic 3 모델 다운로드를 시작합니다 (${mb(model?.downloadBytes ?? 0)}, 저장 위치: ${model?.path ?? ""})`);
    try {
      const s = await supertonicDownload((pr) => setDownload(pr));
      setModel(s);
      log(`Supertonic 3 모델을 내려받았습니다 (${mb(s.bytes)})`);
    } catch (e) {
      log(`모델 다운로드 실패: ${e instanceof Error ? e.message : e}. 다시 누르면 받지 못한 파일부터 이어서 받습니다.`, "error");
      supertonicStatus().then(setModel).catch(() => {});
    } finally {
      setDownload(null);
    }
  };

  const preview = async () => {
    const text = project.scenes.find((s) => s.narration.trim())?.narration ?? "안녕하세요. 이 목소리로 이야기를 들려드릴게요.";
    setPreviewing(true);
    try {
      const buf = await synthesizeToBuffer({ engine: n.engine, voice: n.voice, rate: n.rate, lang, text });
      const ac = audioContext();
      await ac.resume();
      const src = ac.createBufferSource();
      const gain = ac.createGain();
      gain.gain.value = n.volume;
      src.buffer = buf;
      src.connect(gain).connect(ac.destination);
      src.start();
      src.onended = () => setPreviewing(false);
    } catch (e) {
      log(`미리 듣기 실패: ${e instanceof Error ? e.message : e}`, "error");
      setPreviewing(false);
    }
  };

  const engine = ENGINES.find((e) => e.id === n.engine)!;
  const needsModel = n.engine === "supertonic" && model && !model.installed;
  const ready = n.engine !== "none" && !!n.voice && !voiceError && !needsModel;

  return (
    <>
      <div className="section-title">내레이션 음성</div>
      <div className="field">
        <label>음성 엔진</label>
        <select value={n.engine} onChange={(e) => set({ engine: e.target.value as TtsEngine, voice: "" })}>
          {ENGINES.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
        <div className="muted small-text">{engine.hint}</div>
      </div>

      {n.engine === "supertonic" && model && (
        <div className={`model-box ${model.installed ? "ok" : ""}`}>
          {model.installed ? (
            <div className="small-text">
              ✓ 음성 모델 설치됨 · {mb(model.bytes)}
              <div className="muted ellipsis" title={model.path}>
                {model.path}
              </div>
            </div>
          ) : download ? (
            <div className="small-text">
              <div>음성 모델을 내려받는 중입니다</div>
              {download !== "starting" && download.totalSize > 0 ? (
                <>
                  <div className="progress">
                    <span style={{ width: `${(download.totalDownloaded / download.totalSize) * 100}%` }} />
                  </div>
                  <div className="muted">
                    {mb(download.totalDownloaded)} / {mb(download.totalSize)} ({Math.round((download.totalDownloaded / download.totalSize) * 100)}%) · 파일{" "}
                    {download.index + 1}/{download.count}
                  </div>
                </>
              ) : (
                <div className="muted">파일 크기를 확인하는 중…</div>
              )}
              <div className="muted">앱을 닫아도 다음에 이어서 받을 수 있습니다.</div>
            </div>
          ) : (
            <div className="small-text">
              <div>
                이 엔진을 쓰려면 음성 모델(<b>{mb(model.downloadBytes)}</b>)을 한 번 내려받아야 합니다. 인터넷이 필요하며, 받은 뒤에는 오프라인으로 동작합니다.
              </div>
              <button className="primary" onClick={() => setConfirming(true)}>
                모델 다운로드…
              </button>
            </div>
          )}
        </div>
      )}

      {confirming && model && (
        <div className="modal-backdrop" onClick={() => setConfirming(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Supertonic 3 음성 모델 다운로드</h2>
            <dl className="kv">
              <dt>크기</dt>
              <dd>{mb(model.downloadBytes)} (파일 17개)</dd>
              <dt>출처</dt>
              <dd className="selectable">{model.source}</dd>
              <dt>저장 위치</dt>
              <dd className="selectable">{model.path}</dd>
              <dt>라이선스</dt>
              <dd>BigScience OpenRAIL-M (Supertone 제공, 무료·상업적 이용 가능)</dd>
            </dl>
            <div className="notice">
              <b>이 모델은 다음 용도로 쓸 수 없습니다</b>
              <ul>
                <li>법을 어기는 용도, 미성년자에게 해를 끼치는 용도</li>
                <li>동의 없이 다른 사람을 사칭하거나 목소리를 흉내 내는 용도 (딥페이크 등)</li>
                <li>남을 해칠 목적의 허위 정보, 개인 정보, 명예훼손·괴롭힘 콘텐츠</li>
                <li>차별하거나 취약한 사람을 이용하는 용도</li>
              </ul>
              <b>만든 영상을 공개할 때는</b> 음성이 AI로 생성되었다는 사실을 알기 쉽게 밝혀야 합니다.
              <div className="muted">전체 조건은 내려받은 모델 폴더의 LICENSE 파일에 있습니다.</div>
            </div>
            <div className="row end">
              <button onClick={() => setConfirming(false)}>취소</button>
              <button className="primary" onClick={downloadModel}>
                동의하고 다운로드
              </button>
            </div>
          </div>
        </div>
      )}

      {n.engine !== "none" && (
        <>
          <div className="field">
            <label>목소리</label>
            <select value={n.voice} disabled={loading || !voices.length} onChange={(e) => set({ voice: e.target.value })}>
              {loading && <option>불러오는 중…</option>}
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                  {v.gender && !/여성|남성/.test(v.name) ? ` · ${v.gender === "Female" ? "여성" : v.gender === "Male" ? "남성" : v.gender}` : ""}
                </option>
              ))}
            </select>
            {voiceError && <div className="error-box">{voiceError}</div>}
          </div>
          <div className="grid2">
            <div className="field">
              <label>말하기 속도 ×{n.rate.toFixed(2)}</label>
              <input type="range" min={0.7} max={1.5} step={0.05} value={n.rate} onChange={(e) => set({ rate: +e.target.value })} />
            </div>
            <div className="field">
              <label>음량 {Math.round(n.volume * 100)}%</label>
              <input type="range" min={0.2} max={1} step={0.05} value={n.volume} onChange={(e) => set({ volume: +e.target.value })} />
            </div>
          </div>
          <div className="field">
            <label>장면 길이</label>
            <select value={n.fit} onChange={(e) => set({ fit: e.target.value as NarrationFit })}>
              {FITS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div className="row wrap">
            <button disabled={!ready || previewing} onClick={preview}>
              {previewing ? "재생 중…" : "미리 듣기"}
            </button>
            <button className="primary" disabled={!ready || busy || !project.scenes.length} onClick={onGenerate}>
              장면 음성 만들기
            </button>
          </div>
          <div className="muted small-text">MP4로 내보낼 때도 아직 만들지 않은 음성은 자동으로 만들어 넣습니다.</div>
        </>
      )}
    </>
  );
}
