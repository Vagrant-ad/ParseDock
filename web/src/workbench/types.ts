import type {
  Anchor as ApiAnchor,
  Asset as ApiAsset,
  Block as ApiBlock,
  ExportPart as ApiExportPart,
  IR as ApiIR,
  LocationResult as ApiLocationResult,
  Page as ApiPage,
  Quality as ApiQuality,
  QualityIssue as ApiQualityIssue,
  Revision as ApiRevision,
} from "../types/api";

export type Anchor = ApiAnchor;
export type Asset = ApiAsset;
export type Block = ApiBlock;
export type ExportPart = ApiExportPart;
export type IR = ApiIR;
export type LocationResult = ApiLocationResult;
export type Page<T> = ApiPage<T>;
export type Quality = ApiQuality;
export type QualityIssue = ApiQualityIssue;
export type Revision = ApiRevision;

export interface Route {
  taskId: string;
  requestNo: string;
  revNo: string;
}

export type Access = "full" | "location" | "denied";
export type WorkbenchTab = "blocks" | "assets" | "quality";

export interface Selection {
  blockNo: number;
  partNo: number;
}

export interface SelectOptions {
  reveal?: boolean;
  showBlocks?: boolean;
  focus?: boolean;
}

export type Query =
  | { page_no: number }
  | { node_path: string }
  | { sheet_name?: string; cell_range: string };

export interface Client {
  getResult(requestNo: string, revNo: number, signal?: AbortSignal): Promise<IR>;
  getPreview(requestNo: string, revNo: number, query: Query, signal?: AbortSignal): Promise<Blob>;
  downloadOriginal?(fileId: string, signal?: AbortSignal): Promise<Blob>;
  downloadAsset(requestNo: string, revNo: number, blockNo: number, signal?: AbortSignal): Promise<Blob>;
  exportResult(requestNo: string, revNo: number, part: ExportPart, signal?: AbortSignal): Promise<Blob>;
  getLocation(requestNo: string, revNo?: number, signal?: AbortSignal): Promise<LocationResult>;
  listRevisions(
    requestNo: string,
    params: { page?: number; size?: number },
    signal?: AbortSignal,
  ): Promise<Page<Revision>>;
}

export interface AccessResolution {
  access: Access;
  fileId?: string;
  filename?: string;
  formatCode?: string;
  message?: string;
}
