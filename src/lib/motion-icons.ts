// Icons for motion-graphics slides: a curated subset of Lucide (ISC licence),
// drawn on canvas from Lucide's 24x24 stroke icon nodes. Importing icons by
// name keeps the bundle to this list.
import {
  Activity, Award, ArrowRight, ArrowUpRight, Bell, Bike, BookOpen, Bot, Brain, Briefcase, Building, Calendar, Car, ChartBar, ChartColumn,
  ChartLine, ChartPie, Check, CircleCheck, CircleDollarSign, CircleQuestionMark, CircleX, Clock, Cloud, Code, Coffee, Coins, Compass, Cpu,
  Database, DollarSign, Download, Droplet, Earth, Eye, Factory, FileText, Flag, FlaskConical, Flame, Folder, Funnel, Gauge, Gift, GitBranch,
  Globe, GraduationCap, Handshake, HeartPulse, Heart, Hourglass, House, Image, Info, Key, Landmark, Layers, LayoutGrid, Leaf, Lightbulb, Link,
  ListChecks, Lock, Mail, MapPin, Megaphone, MessageCircle, Mic, Microscope, Monitor, Moon, Mountain, Network, Package, PenTool, Pencil, Percent,
  Phone, PiggyBank, Plane, Play, Presentation, Puzzle, Receipt, Recycle, RefreshCw, Repeat, Rocket, Scale, School, Search, Server, Settings,
  Share2, Shield, ShieldCheck, Ship, ShoppingCart, Smartphone, Sparkles, Star, Stethoscope, Sun, Target, ThumbsUp, Timer, TrainFront, TrendingDown,
  TrendingUp, TriangleAlert, Trophy, Truck, Upload, User, UserCheck, Users, Video, Wallet, Wifi, Workflow, Wrench, Zap,
} from "lucide";

type IconNode = [tag: string, attrs: Record<string, string | number | undefined>][];

/** Name the model writes -> Lucide icon. */
export const ICONS: Record<string, IconNode> = {
  activity: Activity, award: Award, "arrow-right": ArrowRight, "arrow-up-right": ArrowUpRight, bell: Bell, bike: Bike, book: BookOpen, bot: Bot,
  brain: Brain, briefcase: Briefcase, building: Building, calendar: Calendar, car: Car, "chart-bar": ChartBar, "chart-column": ChartColumn,
  "chart-line": ChartLine, "chart-pie": ChartPie, check: Check, "check-circle": CircleCheck, "dollar-circle": CircleDollarSign,
  question: CircleQuestionMark, "x-circle": CircleX, clock: Clock, cloud: Cloud, code: Code, coffee: Coffee, coins: Coins, compass: Compass,
  cpu: Cpu, database: Database, dollar: DollarSign, download: Download, droplet: Droplet, earth: Earth, eye: Eye, factory: Factory,
  document: FileText, flag: Flag, flask: FlaskConical, flame: Flame, folder: Folder, funnel: Funnel, gauge: Gauge, gift: Gift,
  "git-branch": GitBranch, globe: Globe, "graduation-cap": GraduationCap, handshake: Handshake, "heart-pulse": HeartPulse, heart: Heart,
  hourglass: Hourglass, home: House, image: Image, info: Info, key: Key, bank: Landmark, layers: Layers, grid: LayoutGrid, leaf: Leaf,
  lightbulb: Lightbulb, link: Link, checklist: ListChecks, lock: Lock, mail: Mail, "map-pin": MapPin, megaphone: Megaphone,
  message: MessageCircle, mic: Mic, microscope: Microscope, monitor: Monitor, moon: Moon, mountain: Mountain, network: Network,
  package: Package, "pen-tool": PenTool, pencil: Pencil, percent: Percent, phone: Phone, "piggy-bank": PiggyBank, plane: Plane, play: Play,
  presentation: Presentation, puzzle: Puzzle, receipt: Receipt, recycle: Recycle, refresh: RefreshCw, repeat: Repeat, rocket: Rocket,
  scale: Scale, school: School, search: Search, server: Server, settings: Settings, share: Share2, shield: Shield, "shield-check": ShieldCheck,
  ship: Ship, cart: ShoppingCart, smartphone: Smartphone, sparkles: Sparkles, star: Star, stethoscope: Stethoscope, sun: Sun, target: Target,
  "thumbs-up": ThumbsUp, timer: Timer, train: TrainFront, "trending-down": TrendingDown, "trending-up": TrendingUp, warning: TriangleAlert,
  trophy: Trophy, truck: Truck, upload: Upload, user: User, "user-check": UserCheck, users: Users, video: Video, wallet: Wallet, wifi: Wifi,
  workflow: Workflow, wrench: Wrench, zap: Zap,
};

export const ICON_NAMES = Object.keys(ICONS);

const n = (v: string | number | undefined, d = 0) => (v === undefined ? d : typeof v === "number" ? v : parseFloat(v) || d);

/** One Lucide node as a Path2D in the icon's 24x24 space. */
function nodePath(tag: string, a: Record<string, string | number | undefined>): Path2D | null {
  const p = new Path2D();
  switch (tag) {
    case "path":
      return a.d ? new Path2D(String(a.d)) : null;
    case "circle":
      p.arc(n(a.cx), n(a.cy), n(a.r), 0, Math.PI * 2);
      return p;
    case "ellipse":
      p.ellipse(n(a.cx), n(a.cy), n(a.rx), n(a.ry), 0, 0, Math.PI * 2);
      return p;
    case "line":
      p.moveTo(n(a.x1), n(a.y1));
      p.lineTo(n(a.x2), n(a.y2));
      return p;
    case "rect": {
      const r = n(a.rx, n(a.ry));
      p.roundRect(n(a.x), n(a.y), n(a.width), n(a.height), r);
      return p;
    }
    case "polyline":
    case "polygon": {
      const pts = String(a.points ?? "").trim().split(/[\s,]+/).map(Number);
      for (let i = 0; i + 1 < pts.length; i += 2) (i ? p.lineTo : p.moveTo).call(p, pts[i], pts[i + 1]);
      if (tag === "polygon") p.closePath();
      return p;
    }
  }
  return null;
}

const pathCache = new Map<string, Path2D[]>();

function iconPaths(name: string): Path2D[] {
  let paths = pathCache.get(name);
  if (!paths) {
    paths = (ICONS[name] ?? []).map(([tag, attrs]) => nodePath(tag, attrs)).filter((x): x is Path2D => !!x);
    pathCache.set(name, paths);
  }
  return paths;
}

/** Strokes icon `name` centred at (cx, cy), `size` px wide, in the Lucide line style. */
export function drawIcon(ctx: CanvasRenderingContext2D, name: string, cx: number, cy: number, size: number, color: string) {
  const paths = iconPaths(name);
  if (!paths.length) return;
  const k = size / 24;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(k, k);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const p of paths) ctx.stroke(p);
  ctx.restore();
}
