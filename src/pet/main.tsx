import ReactDOM from "react-dom/client";
import PetApp from "./PetApp";
import "./pet.css";

// StrictMode 的双挂载会触发双 effect,桌宠的 rAF/监听器清理已做到位,
// 但为了动画时序稳定,这里不套 StrictMode。
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<PetApp />);
