import { Module } from '@nestjs/common';
import { NotificationModule } from '../notification/notification.module';
import { EscalationAdminService } from './escalation-admin.service';
import { EscalationAdminController, EscalationController } from './escalation.controller';
import { OnCallController } from './on-call.controller';
import { OnCallService } from './on-call.service';
import { EscalationConsumer, EscalationService } from './escalation.service';

@Module({
  imports: [NotificationModule],
  controllers: [EscalationController, EscalationAdminController, OnCallController],
  providers: [EscalationService, EscalationConsumer, EscalationAdminService, OnCallService],
  exports: [EscalationConsumer],
})
export class EscalationModule {}
