/**
 * Demo adapted from patternfly-react, pinned commit 5276afd0951e2cfa67fb4cd4dd41b5a9024e7a0a.
 * Source: packages/react-core/src/components/Tabs/examples/TabsUnmountingInvisibleChildren.tsx
 * Referenced by the react producer's artifact as example component "TabsUnmountingInvisibleChildren".
 * The site must not import from sources/, so demos are vendored here.
 */
import { useState } from 'react';
import { Tabs, Tab, TabTitleText } from '@patternfly/react-core';

export const TabsUnmountingInvisibleChildren: React.FunctionComponent = () => {
  const [activeTabKey, setActiveTabKey] = useState<string | number>(0);
  // Toggle currently active tab
  const handleTabClick = (
    event: React.MouseEvent<any> | React.KeyboardEvent | MouseEvent,
    tabIndex: string | number
  ) => {
    setActiveTabKey(tabIndex);
  };

  return (
    <Tabs
      unmountOnExit
      activeKey={activeTabKey}
      onSelect={handleTabClick}
      aria-label="Tabs in the unmounting invisible children example"
      role="region"
    >
      <Tab eventKey={0} title={<TabTitleText>Tab item 1</TabTitleText>} aria-label="Invisible children tab 1">
        Tab 1 section
      </Tab>
      <Tab eventKey={1} title={<TabTitleText>Tab item 2</TabTitleText>} aria-label="Invisible children tab 2">
        Tab 2 section
      </Tab>
      <Tab eventKey={2} title={<TabTitleText>Tab item 3</TabTitleText>} aria-label="Invisible children tab 3">
        Tab 3 section
      </Tab>
    </Tabs>
  );
};
