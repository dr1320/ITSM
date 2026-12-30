import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { User } from '../auth/auth.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { ApprovalsService } from './approvals.service';

class DecisionDto {
  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  /** Required when rejecting. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

class AskAgainDto {
  @IsString()
  @Length(5, 2000)
  note!: string;
}

/** Open to every signed-in user: a manager who approves a request need not be IT staff. */
@ApiTags('approvals')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Permissions('tickets:read')
@Controller()
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get('approvals')
  @ApiOperation({ summary: 'What waits for my decision, and my latest decisions' })
  mine(@CurrentUser() user: User) {
    return this.approvals.mine(user);
  }

  @Post('approvals/:id/decision')
  @HttpCode(200)
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() body: DecisionDto, @CurrentUser() user: User) {
    return this.approvals.decide(user, id, body.decision, body.comment);
  }

  @Get('tickets/:id/approvals')
  @ApiOperation({ summary: 'Approvals and change plan of a ticket' })
  forTicket(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.approvals.forTicket(user, id);
  }

  @Post('tickets/:id/approvals')
  @HttpCode(200)
  @ApiOperation({ summary: 'Ask again after a rejection' })
  askAgain(@Param('id', ParseUUIDPipe) id: string, @Body() body: AskAgainDto, @CurrentUser() user: User) {
    return this.approvals.askAgain(user, id, body.note);
  }
}
