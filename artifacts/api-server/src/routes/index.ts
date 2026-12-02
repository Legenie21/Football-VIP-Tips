import { Router, type IRouter } from "express";
import healthRouter from "./health";
import accountsRouter from "./accounts";
import businessRouter from "./business";

const router: IRouter = Router();

router.use(healthRouter);
router.use(accountsRouter);
// Predictions, VIP memberships, Mobile Money and administration use the same
// MariaDB database as the accounts (tables from scripts/sql/002-*.sql).
// The legacy Drizzle modules football.ts/admin.ts are preserved but not mounted.
router.use(businessRouter);
router.use((_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(404).json({ error: "Ressource introuvable." });
});

export default router;
