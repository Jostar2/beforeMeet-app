"use client";
// 좁은 화면에서만 보이는 "목록으로"(넓으면 목록이 옆에 있다). 분류함 상세 맨 위.
import { ArrowLeft } from "lucide-react";
import { Button } from "../../kit/Button";
import styles from "./triage.module.css";

export function BackToList({ onBack }: { onBack: () => void }) {
  return <Button variant="ghost" size="sm" className={styles.back} icon={<ArrowLeft size={14} aria-hidden="true" />} onClick={onBack}>목록으로</Button>;
}
