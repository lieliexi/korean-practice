CREATE TABLE `rooms` (
	`code` text PRIMARY KEY NOT NULL,
	`revision` text NOT NULL,
	`expires` integer NOT NULL,
	`payload` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `rooms_expiry` ON `rooms` (`expires`);