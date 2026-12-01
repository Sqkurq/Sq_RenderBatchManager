import { useEffect, useState } from "react";
import { callHostData, isCEP } from "../host/evalHost";
import "./main.scss";

// P0: レンダーキューのアイテム数を表示するだけの確認用画面
export const App = () => {
  const [count, setCount] = useState<string>("未取得");
  const [error, setError] = useState<string>("");

  const refresh = async () => {
    try {
      const { data } = await callHostData<{ numItems: number; aeVersion: string }>("rbmPing");
      setCount(`${data.numItems} 件 (AE ${data.aeVersion})`);
      setError("");
    } catch (e) {
      setError(String((e as Error).message || e));
    }
  };

  useEffect(() => {
    if (isCEP()) refresh();
  }, []);

  return (
    <div className="app">
      <nav className="topbar">
        <button className="primary grow" onClick={refresh}>
          レンダーキューを取得
        </button>
      </nav>
      <main className="content">
        <div className="context-row">
          <span className="caption">キュー</span>
          <span className="context-value">{count}</span>
        </div>
      </main>
      <footer className="statusbar">
        <span className={error ? "status error" : "status"}>{error || "Render Batch Manager"}</span>
      </footer>
    </div>
  );
};
