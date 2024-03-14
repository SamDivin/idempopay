import { createService } from "./service.js";
import express from "express";
const service = await createService();
const host = express();
host.get("/", (_req, res) => res.redirect("/apps/idempopay/"));
host.use("/apps/idempopay", service.app);
const server = host.listen(Number(process.env.PORT ?? 4027), "0.0.0.0", () =>
  console.log("idempopay listening"),
);
process.once("SIGTERM", () => {
  server.close();
  void service.dispose();
});
