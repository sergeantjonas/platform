import { Button, type ButtonProps } from './button.tsx';
import { Icon } from './icon.tsx';
import type { IconPath } from './icons.ts';
import { Tooltip, type WithTooltip } from './tooltip.tsx';

export type IconButtonProps = Omit<
  ButtonProps,
  'icon' | 'children' | 'aria-label' | keyof WithTooltip
> & {
  icon: IconPath;
  /** Its name for a screen reader, which also shows as its tooltip. */
  label: string;
};

/** A button with only an icon. A phone shows no tooltip, so take an icon that everyone knows. */
export function IconButton({ icon, label, variant = 'quiet', ...props }: IconButtonProps) {
  return (
    <Tooltip text={label} isName>
      {(tooltip) => (
        <Button {...props} {...tooltip} variant={variant} icon>
          <Icon of={icon} />
        </Button>
      )}
    </Tooltip>
  );
}
