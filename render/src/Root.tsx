import { Composition } from "remotion";
import { Scenara, scenaraMetadata } from "./Scenara";

export const Root = () => (
  <Composition
    id="Scenara"
    component={Scenara}
    durationInFrames={30}
    fps={30}
    width={1280}
    height={720}
    defaultProps={{ project: null, audioFile: null }}
    calculateMetadata={scenaraMetadata}
  />
);
