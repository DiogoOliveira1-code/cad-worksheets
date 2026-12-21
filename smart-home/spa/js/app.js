// Ponto de entrada da SPA.
import { startRouter } from "./router.js";
import { initDashboard } from "./views/dashboard.js";
import { initRules } from "./views/rules.js";
import { initDevices } from "./views/devices.js";
import { initLogin } from "./views/login.js";
import{onAuthChange}from "./services/auth.js";  

$(function () {
  startRouter();
  initDashboard();
  initRules();
  initDevices();
  initLogin(); 


  onAuthChange((user) => console.log("Sessão:", user ? user.email : "nenhuma"));


});

VANTA.NET({
  el: "#bg",
  mouseControls: true,
  touchControls: true,
  gyroControls: false,
  minHeight: 200.00,
  minWidth: 200.00,
  scale: 1.00,
  scaleMobile: 1.00,
  color: 0x3f4bff,
  backgroundColor: 0x0,
  points: 18.00,
  maxDistance: 19.00,
  spacing: 10.00
})
