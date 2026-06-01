import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "科技萃取器 — 打破信息差，升级认知",
  description: "每天精选 4 条科技洞察：背景、个人影响、认知框架与思考题，早餐或通勤 10 分钟真正搞懂",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <body className="bg-gray-50 text-gray-900 antialiased">{children}</body>
    </html>
  );
}
