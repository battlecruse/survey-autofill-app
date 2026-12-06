export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const EMAIL_SCOPE = "https://www.googleapis.com/auth/userinfo.email";
export const PROFILE_SCOPE = "https://www.googleapis.com/auth/userinfo.profile";
export const SCOPES = [EMAIL_SCOPE, PROFILE_SCOPE, DRIVE_FILE_SCOPE];

export type AppConfig = {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_API_KEY?: string;
  GOOGLE_APP_ID?: string;
};

type TokenResponse = {
  access_token?: string;
  error?: string;
  scope?: string;
};

type TokenClient = {
  requestAccessToken: (opts?: { prompt?: string }) => void;
};

type GoogleAccounts = {
  oauth2: {
    initTokenClient: (opts: {
      client_id: string;
      scope: string;
      include_granted_scopes: boolean;
      callback: (token: TokenResponse) => void;
      error_callback?: (err: { type?: string }) => void;
    }) => TokenClient;
    hasGrantedAllScopes: (token: TokenResponse, ...scopes: string[]) => boolean;
    revoke: (token: string, done: (response: { successful?: boolean; error?: string }) => void) => void;
  };
};

declare global {
  interface Window {
    APP_CONFIG?: AppConfig;
    google?: { accounts: GoogleAccounts };
  }
}

export function clientId(): string {
  return window.APP_CONFIG?.GOOGLE_CLIENT_ID || "";
}

export function scopeStatus(granted: string | undefined): "ok" | "missing" {
  const got = new Set((granted || "").split(/\s+/).filter(Boolean));
  return got.has(DRIVE_FILE_SCOPE) ? "ok" : "missing";
}

let scriptPromise: Promise<void> | null = null;

function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("구글 로그인 스크립트를 불러오지 못했어요."));
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

export type Session = {
  token: string;
  email: string;
  name: string;
  picture: string;
  scope: string;
  missingDrive: boolean;
};

const STORED_TOKEN_KEYS = ["survey-autofill.token.v1", "survey-autofill.session.v1"];

export function clearStoredAuth() {
  for (const store of [globalThis.localStorage, globalThis.sessionStorage]) {
    if (!store) continue;
    try {
      for (const key of STORED_TOKEN_KEYS) store.removeItem(key);
    } catch {
      /* 사생활 보호 모드에서는 저장소가 막혀 있을 수 있다. */
    }
  }
}

export async function signOut(token: string): Promise<void> {
  clearStoredAuth();
  if (!token) return;
  try {
    await loadGis();
  } catch {
    return;
  }
  const revoke = window.google?.accounts?.oauth2?.revoke;
  if (!revoke) return;
  await new Promise<void>((resolve) => {
    try {
      revoke(token, () => resolve());
    } catch {
      resolve();
    }
  });
}

export async function signIn(prompt: "consent" | "" = ""): Promise<Session> {
  const id = clientId();
  if (!id) throw new Error("OAuth 클라이언트 설정이 없어요.");
  await loadGis();
  const oauth = window.google?.accounts.oauth2;
  if (!oauth) throw new Error("구글 로그인을 시작하지 못했어요.");
  const token = await new Promise<TokenResponse>((resolve, reject) => {
    const client = oauth.initTokenClient({
      client_id: id,
      scope: SCOPES.join(" "),
      include_granted_scopes: true,
      callback: (response) => {
        if (response.error || !response.access_token) reject(new Error("로그인이 취소되었거나 권한이 없어요."));
        else resolve(response);
      },
      error_callback: () => reject(new Error("로그인 창을 열지 못했어요.")),
    });
    client.requestAccessToken(prompt ? { prompt } : undefined);
  });
  const granted = token.scope || "";
  const missing =
    typeof oauth.hasGrantedAllScopes === "function"
      ? !oauth.hasGrantedAllScopes(token, DRIVE_FILE_SCOPE)
      : scopeStatus(granted) === "missing";
  let email = "";
  let name = "";
  let picture = "";
  try {
    const me = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    if (me.ok) {
      const profile = (await me.json()) as { email?: string; name?: string; picture?: string };
      email = profile.email || "";
      name = profile.name || "";
      picture = profile.picture || "";
    }
  } catch {
    email = "";
  }
  return { token: token.access_token || "", email, name, picture, scope: granted, missingDrive: missing };
}
