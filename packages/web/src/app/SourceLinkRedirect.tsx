import { useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { openDatasetWhenInScene } from "@/features/datasets/drawer/openDatasetWhenInScene";
import { ROUTES } from "@/shared/config/routes";

/**
 * An old `/sources/:sourceId` link (#177). The source pages retired with the app sidebar and the
 * dashboard (#147 ruling 7), so the link opens the Scene, with the Datasets drawer open on that
 * Dataset once it is in the Scene, and only the Scene otherwise.
 */
export const SourceLinkRedirect = () => {
  const { sourceId = "" } = useParams<{ sourceId: string }>();
  const navigate = useNavigate();

  useEffect(() => {
    openDatasetWhenInScene(sourceId);
    navigate(ROUTES.scene, { replace: true });
  }, [sourceId, navigate]);

  return null;
};
