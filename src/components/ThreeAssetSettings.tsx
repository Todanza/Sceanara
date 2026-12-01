// Status, consent dialog and download progress for the 3D asset pack
// (mirrors the Supertonic model download in NarrationSettings).
import { useEffect, useState } from "react";
import { ASSETS, PACK_BYTES, PACK_FILES, packDownload, packStatus, type PackProgress, type PackStatus } from "../lib/assets3d";

const mb = (bytes: number) => `${(bytes / 1048576).toFixed(1)}MB`;

interface Props {
  log: (m: string, level?: "info" | "error") => void;
  /** Bumped by the parent to re-check (e.g. when the format changes). */
  refresh?: number;
}

export function ThreeAssetSettings({ log, refresh = 0 }: Props) {
  const [status, setStatus] = useState<PackStatus | null>(null);
  const [error, setError] = useState("");
  const [download, setDownload] = useState<PackProgress | "starting" | null>(null);
  const [confirming, setConfirming] = useState(false);

  const check = () => {
    packStatus()
      .then((s) => {
        setStatus(s);
        setError("");
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };
  useEffect(check, [refresh]);

  const start = async () => {
    setConfirming(false);
    setDownload("starting");
    log(`3D 자산 팩 다운로드를 시작합니다 (${mb(PACK_BYTES)}, 저장 위치: ${status?.path ?? ""})`);
    try {
      const s = await packDownload((pr) => setDownload(pr));
      setStatus(s);
      log(`3D 자산 팩을 내려받았습니다 (${mb(s.bytes)}, 파일 ${PACK_FILES.length}개)`);
    } catch (e) {
      log(`3D 자산 팩 다운로드 실패: ${e instanceof Error ? e.message : e}. 다시 누르면 받지 못한 파일부터 이어서 받습니다.`, "error");
      check();
    } finally {
      setDownload(null);
    }
  };

  const groups = (["hdri", "texture", "character", "model"] as const).map((k) => ({ kind: k, items: ASSETS.filter((a) => a.kind === k) }));
  const kindLabel = {
    hdri: "HDRI 환경광 2k (Poly Haven, CC0)",
    texture: "PBR 텍스처 2k (Poly Haven, CC0)",
    character: "리깅된 캐릭터, 애니메이션 76개씩 (KayKit Adventurers, CC0)",
    model: "소품·자연물·동물 (Poly Haven CC0 · Quaternius CC0 · Kenney 스타터 키트 MIT · Khronos 샘플)",
  };

  return (
    <>
      <div className={`model-box ${status?.installed ? "ok" : ""}`}>
        {error ? (
          <div className="error-box">{error}</div>
        ) : !status ? (
          <div className="small-text muted">3D 자산 팩을 확인하는 중…</div>
        ) : status.installed ? (
          <div className="small-text">
            ✓ 3D 자산 팩 설치됨 · {mb(status.bytes)} · 파일 {PACK_FILES.length}개
            <div className="muted ellipsis" title={status.path}>
              {status.path}
            </div>
          </div>
        ) : download ? (
          <div className="small-text">
            <div>3D 자산 팩을 내려받는 중입니다</div>
            {download !== "starting" && download.totalSize > 0 ? (
              <>
                <div className="progress">
                  <span style={{ width: `${(download.totalDownloaded / download.totalSize) * 100}%` }} />
                </div>
                <div className="muted">
                  {mb(download.totalDownloaded)} / {mb(download.totalSize)} ({Math.round((download.totalDownloaded / download.totalSize) * 100)}%) · {download.file}
                </div>
              </>
            ) : (
              <div className="muted">연결하는 중…</div>
            )}
          </div>
        ) : (
          <div className="small-text">
            <div>
              3D 장면이 HDRI 조명, 텍스처, 캐릭터·소품 모델을 쓰려면 3D 자산 팩(<b>{mb(PACK_BYTES)}</b>)을 한 번 내려받아야 합니다.
              {status.missing.length < PACK_FILES.length && ` 파일 ${PACK_FILES.length - status.missing.length}개는 이미 있습니다.`} 팩 없이도 기본 도형만으로 된 3D 장면은 만들 수 있습니다.
            </div>
            <button className="primary" onClick={() => setConfirming(true)}>
              3D 자산 팩 다운로드…
            </button>
          </div>
        )}
      </div>

      {confirming && status && (
        <div className="modal-backdrop" onClick={() => setConfirming(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>3D 자산 팩 다운로드</h2>
            <dl className="kv">
              <dt>크기</dt>
              <dd>{mb(PACK_BYTES)} (파일 {PACK_FILES.length}개)</dd>
              <dt>출처</dt>
              <dd className="selectable">dl.polyhaven.org (Poly Haven) · raw.githubusercontent.com (KayKit-Game-Assets, trebeljahr/quaternius-showcase 미러의 Quaternius 모델, KenneyNL 스타터 키트, KhronosGroup glTF-Sample-Assets)</dd>
              <dt>저장 위치</dt>
              <dd className="selectable">{status.path}</dd>
              <dt>라이선스</dt>
              <dd>Poly Haven CC0 · KayKit CC0 · Quaternius CC0 · Kenney MIT · Khronos 여우 모델은 CC0 모델 + CC BY 4.0 애니메이션</dd>
            </dl>
            <div className="notice">
              <b>포함 내용</b>
              {groups.map((g) => (
                <div key={g.kind}>
                  <div className="muted">{kindLabel[g.kind]}</div>
                  <div>{g.items.map((a) => a.name).join(", ")}</div>
                </div>
              ))}
              <div className="muted" style={{ marginTop: 6 }}>
                모두 무료로 상업적 이용이 가능합니다. 여우 모델(Fox)의 애니메이션은 CC BY 4.0이므로, 그 모델이 나오는 영상을 공개할 때는 제작자(tomkranis, 모델 PixelMannen)를 밝혀야 합니다. Kenney 모델은 MIT 라이선스로 저작권 표시가 권장됩니다. 파일은 고정된 버전(커밋)에서 받으며, 앱은 다른 주소에서 자산을 받지 않습니다.
              </div>
            </div>
            <div className="row end">
              <button onClick={() => setConfirming(false)}>취소</button>
              <button className="primary" onClick={start}>
                동의하고 다운로드
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
