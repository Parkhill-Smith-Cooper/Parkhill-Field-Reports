import { Portal, Tooltip } from "@chakra-ui/react";

/** Shows "Edit" when its button (a pencil) is hovered or focused. */
export function EditTip({ children }: { children: React.ReactElement }) {
  return (
    <Tooltip.Root openDelay={200} closeDelay={0} positioning={{ placement: "bottom" }}>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Portal>
        <Tooltip.Positioner>
          <Tooltip.Content>Edit</Tooltip.Content>
        </Tooltip.Positioner>
      </Portal>
    </Tooltip.Root>
  );
}
