import { useEffect, useState } from "react";
import type { Project, SceneFormat, Settings } from "../types";
import { renderInstall, renderStatus, type RenderStatus } from "../lib/export-remotion";
import { isTauri } from "../lib/platform";
import { ThreeAssetSettings } from "./ThreeAssetSettings";

interface Props {
  project: Project;
  update: (fn: (p: Project) => Project) => void;
  settings: Settings;
  log: (m: string, level?: "info" | "error") => void;
}

export function SceneFormatSettings({ project, update, settings, log }: Props) {
  const fmt = project.style.sceneFormat;
  const [status, setStatus] = useState<RenderStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [installing, setInstalling] = useState<string[] | null>(null);
  const htmlCount = project.scenes.filter((s) => s.format === "html").length;
  const threeCount = project.scenes.filter((s) => s.format === "three").length;
  const mb = (b: number) => `${Math.round(b / 1048576)}MB`;

  const install = async () => {
    setConfirming(false);
    setInstalling(["설치를 시작합니다…"]);
    try {
      const st = await renderInstall((line) => setInstalling((prev) => [...(prev ?? []).slice(-6), line]));
      setStatus(st);
    } catch (e) {
      setStatus((prev) => (prev ? { ...prev, message: `설치 실패: ${e instanceof Error ? e.message : String(e)}` } : prev));
    } finally {
      setInstalling(null);
    }
  };

  const check = () => {
    setChecking(true);
    renderStatus(settings)
      .then(setStatus)
      .catch((e) =>
        setStatus({ node: null, nodePath: null, chrome: null, workerDir: null, installed: false, installDir: "", installBytes: 0, ready: false, message: e instanceof Error ? e.message : String(e) }),
      )
      .finally(() => setChecking(false));
  };
  useEffect(() => {
    if (fmt === "html" || htmlCount > 0) check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fmt, settings.chromePath]);

  return (
    <>
      <div className="section-title">장면 형식</div>
      <div className="field">
        <select value={fmt} onChange={(e) => update((p) => ({ ...p, style: { ...p.style, sceneFormat: e.target.value as SceneFormat } }))}>
          <option value="svg">SVG 그림 (빠름 · 설치 필요 없음)</option>
          <option value="html">HTML + CSS 애니메이션 (표현 풍부 · Chrome과 Node.js 필요)</option>
          <option value="three">3D (Three.js) · 실험 (입체적 · 앱 안에서 바로 내보냄)</option>
          <option value="lineart">선화 · 실험 (펜 선 그림 · 걷고 달리는 인물 · 출력 짧음)</option>
        </select>
        <div className="muted small-text">
          {fmt === "svg"
            ? "장면을 SVG 레이어로 그리고 앱 안에서 바로 MP4로 만듭니다. 60초 영상 내보내기에 10초 안팎이 걸립니다."
            : fmt === "html"
              ? "모델이 장면을 HTML과 CSS 애니메이션으로 씁니다. 빛·그림자·연출이 더 풍부하지만, 장면 생성이 1.5~2배 오래 걸리고 내보내기는 Chrome을 띄워 프레임마다 찍기 때문에 60초 영상에 2~3분이 걸립니다."
              : fmt === "lineart"
                ? "모델이 장면을 JSON 명세(시간대, 화면 크기, 집·가게·나무 같은 소품, 인물의 옷·모자·소지품·움직임)로 쓰고, 앱의 고정 코드가 가는 펜 선으로 그려서 움직입니다. 걸음과 달리기는 발이 미끄러지지 않도록 계산하고, 팔·목도리·가방·풍선은 스프링으로 따라옵니다. 얼굴 표정, 실내, 목록에 없는 사물은 그릴 수 없습니다. 출력이 짧아 빠르고 저렴하며, 앱 안에서 바로 내보냅니다."
                : project.style.threeAuthoring === "code"
                ? "모델이 장면을 Three.js 프로그램으로 씁니다. 표현의 자유도는 가장 높지만, 인물을 기본 도형으로 조립하는 경우가 많고 출력이 길어 비용이 큽니다. 프로그램은 격리된 범위에서 실행되고 외부 자원을 읽지 못합니다."
                : "모델이 장면을 JSON 명세(세트, 자산 배치, 인물과 애니메이션, 조명, 입자, 카메라)로 쓰고, 앱의 고정 코드가 3D 장면을 조립합니다. 리깅된 캐릭터, 2k 텍스처와 HDRI, 빛 번짐·피사계 심도·톤 매핑이 들어가며, 모델이 쓴 내용은 코드로 실행되지 않습니다. 앱 안의 WebGL로 그려서 빠르게 내보냅니다."}
          {" "}
          새로 만드는 장면에만 적용되며, 이미 있는 장면은 형식을 유지합니다.{htmlCount > 0 && ` 현재 HTML 장면 ${htmlCount}개가 있어 내보내기는 렌더 워커를 씁니다.`}
          {threeCount > 0 && htmlCount > 0 && " HTML 장면과 3D 장면이 섞인 프로젝트는 내보낼 수 없으니 한 형식으로 통일하세요."}
        </div>
      </div>
      {fmt === "three" && (
        <div className="field">
          <label>3D 장면 작성 방식</label>
          <select value={project.style.threeAuthoring} onChange={(e) => update((p) => ({ ...p, style: { ...p.style, threeAuthoring: e.target.value as "spec" | "code" } }))}>
            <option value="spec">장면 명세 (권장 · 리깅 캐릭터 · 후처리 · 출력 짧음)</option>
            <option value="code">Three.js 프로그램 (자유도 높음 · 기본 도형 인물)</option>
          </select>
        </div>
      )}
      {(fmt === "three" || threeCount > 0) && <ThreeAssetSettings log={log} refresh={threeCount} />}
      {(fmt === "html" || htmlCount > 0) && (
        <div className={`model-box ${status?.ready ? "ok" : ""}`}>
          <div className="small-text">
            {checking && !status ? "렌더 환경을 확인하는 중…" : status?.ready ? `✓ 렌더 환경 준비됨 · ${status.message}` : `렌더 환경 미비: ${status?.message ?? ""}`}
            {status && !status.ready && (
              <ul className="muted" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                <li>Node.js: {status.node ?? "없음 (https://nodejs.org 에서 설치)"}</li>
                <li>Chrome/Edge: {status.chrome ?? "없음 (설치하거나 설정에서 경로 지정)"}</li>
              </ul>
            )}
          </div>
          {installing && (
            <div className="small-text">
              <div>렌더 워커 구성 요소를 설치하는 중입니다 (npm)…</div>
              <pre className="log-tail">{installing.join("\n")}</pre>
            </div>
          )}
          <div className="row wrap">
            <button className="small" disabled={checking || !!installing} onClick={check}>
              다시 확인
            </button>
            {status && !status.installed && status.node && status.chrome && isTauri() && (
              <button className="primary small" disabled={!!installing} onClick={() => setConfirming(true)}>
                렌더 워커 설치… (약 {mb(status.installBytes)})
              </button>
            )}
          </div>
        </div>
      )}

      {confirming && status && (
        <div className="modal-backdrop" onClick={() => setConfirming(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>HTML 장면 렌더 워커 설치</h2>
            <div className="small-text">
              HTML 장면을 MP4로 내보내려면 Remotion(오픈소스 영상 렌더링 라이브러리)과 그 구성 요소를 내려받아야 합니다. 이미 설치된 Node.js의 npm으로 설치하며, 앱은 인터넷에서 패키지를 받습니다.
            </div>
            <dl className="kv">
              <dt>크기</dt>
              <dd>약 {mb(status.installBytes)} (다운로드 후 디스크 사용량)</dd>
              <dt>출처</dt>
              <dd className="selectable">npm 레지스트리 (registry.npmjs.org)</dd>
              <dt>설치 위치</dt>
              <dd className="selectable">{status.installDir}</dd>
              <dt>사용 도구</dt>
              <dd>{status.node ? `Node.js ${status.node}` : ""} · {status.chrome}</dd>
            </dl>
            <div className="notice">
              <b>라이선스</b>
              <div>Remotion은 개인과 소규모 팀(직원 3명 이하)은 무료이고, 그보다 큰 회사에서 쓰려면 Remotion 회사 라이선스가 필요합니다. 이 앱을 회사에서 쓸 계획이면 remotion.dev/license 를 먼저 확인하세요.</div>
              <div className="muted">설치 중 "중지"를 누르면 설치가 취소됩니다. 설치된 폴더를 지우면 되돌릴 수 있습니다.</div>
            </div>
            <div className="row end">
              <button onClick={() => setConfirming(false)}>취소</button>
              <button className="primary" onClick={install}>
                동의하고 설치
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
