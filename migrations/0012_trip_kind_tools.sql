-- "같이" 1단계: trips를 모임까지 담는 단위로 넓힘. 기존 행은 여행(TRIP) + 전체 도구로 유지.
ALTER TABLE trips ADD COLUMN kind TEXT NOT NULL DEFAULT 'TRIP' CHECK (kind IN ('TRIP', 'GATHERING'));
ALTER TABLE trips ADD COLUMN enabled_tools TEXT NOT NULL DEFAULT '["places","bookings","checklists","expenses"]';
