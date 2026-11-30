import {
  registerSidebarBehavior,
  SidebarItemBehaviors,
} from "@universal-robots/contribution-api";

const behaviors: SidebarItemBehaviors = {
  factory: () => {
    return {
      type: "com-universal-robots-rest-api-connector-rest-api-sidebar",
      version: "1.0.0",
    };
  },
};

registerSidebarBehavior(behaviors);
