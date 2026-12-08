import { initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, signInAnonymously, type Auth } from "firebase/auth";
import { doc, getDoc, getFirestore, setDoc, type Firestore } from "firebase/firestore";
import { INSTRUMENT_ID, INSTRUMENT_VERSION, type Answers, type Phase } from "./assessment/content";

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};
export const firebaseConfigured = Object.values(config).every(Boolean);
let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

async function session(): Promise<{ uid: string; db: Firestore } | null> {
  if (!firebaseConfigured) return null;
  app ??= initializeApp(config);
  auth ??= getAuth(app);
  db ??= getFirestore(app);
  const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
  return { uid: user.uid, db };
}

export interface AssessmentSubmission {
  instrumentId: typeof INSTRUMENT_ID;
  version: typeof INSTRUMENT_VERSION;
  phase: Phase;
  classId: string;
  studentCode: string;
  answers: Answers;
  submittedAt: string;
  answerExposed: false;
  revision: 0;
}

/** A student's first submission is immutable in Firestore rules. */
export async function saveAssessment(record: AssessmentSubmission): Promise<boolean> {
  const s = await session();
  if (!s) return false;
  const ref = doc(s.db, "students", s.uid, "assessments", `${INSTRUMENT_ID}-${record.phase}-${INSTRUMENT_VERSION}`);
  const existing = await getDoc(ref);
  if (existing.exists()) throw new Error("이미 제출된 검사는 수정할 수 없습니다.");
  await setDoc(ref, record);
  return true;
}
