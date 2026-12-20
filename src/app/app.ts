import { Component } from '@angular/core';
import { InstagramFeed } from './instagram-feed/instagram-feed';
import { INSTAGRAM_HANDLE, INSTAGRAM_PROFILE_URL } from './instagram.config';
import { Mascot } from './mascot/mascot';
import { Order } from './order/order';

@Component({
  selector: 'app-root',
  imports: [InstagramFeed, Mascot, Order],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly handle = INSTAGRAM_HANDLE;
  protected readonly profileUrl = INSTAGRAM_PROFILE_URL;
  protected readonly year = new Date().getFullYear();
}
